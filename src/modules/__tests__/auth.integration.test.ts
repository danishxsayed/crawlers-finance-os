/**
 * Full login journey against PostgreSQL:
 * setup → password → scan QR → code → session; lockout; replay; recovery; invites.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { totpCode } from "@/lib/auth/totp";
import {
  acceptInvitation, AUTH_POLICY, beginLogin, bootstrapFounder, confirmTotpSetup, createInvitation,
  createSession, getSessionUserId, revokeSession, startTotpSetup, verifySecondFactor,
} from "@/modules/auth/auth.service";

const url = process.env.TEST_DATABASE_URL;
// Safety: this suite wipes tables, so it only runs on a database whose name contains "test".
if (url && !/\/[^/?]*test[^/?]*(\?|$)/.test(url)) throw new Error("TEST_DATABASE_URL must point to a database with 'test' in its name");

describe.skipIf(!url)("authentication journey", () => {
  const db = new PrismaClient({ datasourceUrl: url });
  const PASSWORD = "Blue-Mango-Ledger-42";
  let founderId = "";
  let companyId = "";
  let secret = "";
  let recoveryCodes: string[] = [];
  let t = Date.UTC(2026, 10, 26, 10, 0, 0);
  const at = () => new Date(t);
  const tick = (sec = 30) => (t += sec * 1000);

  beforeAll(async () => {
    process.env.AUTH_SECRET = "integration-secret-integration-secret-01";
    process.env.SETUP_TOKEN = "setup-token-0123456789";
    // Fresh database state for this suite
    await db.$executeRawUnsafe(`ALTER TABLE audit_logs DISABLE TRIGGER audit_logs_append_only`);
    await db.$executeRawUnsafe(`ALTER TABLE revenue_entries DISABLE TRIGGER revenue_entries_append_only`);
    await db.$executeRawUnsafe(`TRUNCATE companies, users, invitations, sessions, recovery_codes, audit_logs, revenue_entries CASCADE`);
    await db.$executeRawUnsafe(`ALTER TABLE audit_logs ENABLE TRIGGER audit_logs_append_only`);
    await db.$executeRawUnsafe(`ALTER TABLE revenue_entries ENABLE TRIGGER revenue_entries_append_only`);
  });
  afterAll(() => db.$disconnect());

  it("first-run setup needs the SETUP_TOKEN and a strong password", async () => {
    await expect(bootstrapFounder({ setupToken: "wrong", name: "Tahur", email: "founder@crawlers.in", password: PASSWORD }, db)).rejects.toThrow(/token/);
    await expect(bootstrapFounder({ setupToken: process.env.SETUP_TOKEN!, name: "Tahur", email: "founder@crawlers.in", password: "weak" }, db)).rejects.toThrow();
    const r = await bootstrapFounder({ setupToken: process.env.SETUP_TOKEN!, name: "Tahur", email: "Founder@Crawlers.in", password: PASSWORD }, db);
    founderId = r.userId;
    companyId = r.companyId;
    await expect(bootstrapFounder({ setupToken: process.env.SETUP_TOKEN!, name: "X", email: "x@y.in", password: PASSWORD }, db)).rejects.toThrow(/already/);
  });

  it("first login asks to set up Google Authenticator", async () => {
    expect(await beginLogin("founder@crawlers.in", PASSWORD, db, at())).toEqual({ status: "NEEDS_TOTP_SETUP", userId: founderId });
    const s1 = await startTotpSetup(founderId, db);
    const s2 = await startTotpSetup(founderId, db); // page refresh keeps the same QR
    expect(s2.secret).toBe(s1.secret);
    secret = s1.secret;
    expect(s1.url).toContain("otpauth://totp/");
    const raw = await db.user.findUniqueOrThrow({ where: { id: founderId } });
    expect(raw.totpPendingEnc).not.toContain(secret); // encrypted at rest

    await expect(confirmTotpSetup(founderId, "000000", db, at())).rejects.toThrow(/didn't match/);
    const codes = await confirmTotpSetup(founderId, totpCode(secret, t), db, at());
    expect(codes).toHaveLength(8);
    const after = await db.user.findUniqueOrThrow({ where: { id: founderId } });
    expect(after.totpEnabledAt).not.toBeNull();
    expect(after.totpSecretEnc).not.toContain(secret);
    expect(await db.recoveryCode.count({ where: { userId: founderId } })).toBe(8);
    recoveryCodes = codes;
  });

  it("then every login: password + current code, and a code works only once", async () => {
    tick();
    expect(await beginLogin("founder@crawlers.in", PASSWORD, db, at())).toEqual({ status: "NEEDS_TOTP", userId: founderId });
    const code = totpCode(secret, t);
    expect((await verifySecondFactor(founderId, code, db, at())).ok).toBe(true);
    expect((await verifySecondFactor(founderId, code, db, at())).ok).toBe(false); // replay blocked
  });

  it("wrong password gives the same answer as an unknown email", async () => {
    expect(await beginLogin("founder@crawlers.in", "Wrong-Password-99", db, at())).toEqual({ status: "INVALID" });
    expect(await beginLogin("nobody@crawlers.in", PASSWORD, db, at())).toEqual({ status: "INVALID" });
  });

  it("locks the account for 15 minutes after 5 failures", async () => {
    await db.user.update({ where: { id: founderId }, data: { failedLoginCount: 0, lockedUntil: null } });
    for (let i = 0; i < AUTH_POLICY.maxFailedAttempts; i++) await beginLogin("founder@crawlers.in", "Nope-Nope-123", db, at());
    const locked = await beginLogin("founder@crawlers.in", PASSWORD, db, at());
    expect(locked.status).toBe("LOCKED");
    tick(AUTH_POLICY.lockMinutes * 60 + 1);
    expect((await beginLogin("founder@crawlers.in", PASSWORD, db, at())).status).toBe("NEEDS_TOTP");
  });

  it("recovery codes work once each", async () => {
    const [first] = recoveryCodes;
    const r1 = await verifySecondFactor(founderId, first.toLowerCase().replace("-", ""), db, at());
    expect(r1).toMatchObject({ ok: true, usedRecoveryCode: true, recoveryCodesLeft: 7 });
    expect((await verifySecondFactor(founderId, first, db, at())).ok).toBe(false);
  });

  it("sessions: valid, idle timeout, absolute expiry, logout", async () => {
    tick();
    const s = await createSession(founderId, { ip: "1.2.3.4" }, db, at());
    expect(await getSessionUserId(s.token, db, at())).toBe(founderId);
    expect(await getSessionUserId("forged-token", db, at())).toBeNull();
    expect(await getSessionUserId(s.token, db, new Date(t + (AUTH_POLICY.sessionIdleMinutes + 1) * 60_000))).toBeNull();
    expect(await getSessionUserId(s.token, db, new Date(t + AUTH_POLICY.sessionAbsoluteHours * 3_600_000))).toBeNull();
    await revokeSession(s.token, db);
    expect(await getSessionUserId(s.token, db, at())).toBeNull();
    const stored = await db.session.findFirstOrThrow({ where: { userId: founderId } });
    expect(stored.tokenHash).not.toBe(s.token); // only the hash is stored
  });

  it("founder invites a finance manager; link works once; accountant cannot invite", async () => {
    const founder = { userId: founderId, role: "FOUNDER" as const, companyId };
    const { token } = await createInvitation(founder, { email: "fm@crawlers.in", name: "Asha", role: "FINANCE_MANAGER" }, db, at());
    await expect(acceptInvitation(token, "weak", db, at())).rejects.toThrow();
    const { userId } = await acceptInvitation(token, "Green-Ledger-Pass-7", db, at());
    await expect(acceptInvitation(token, "Green-Ledger-Pass-7", db, at())).rejects.toThrow(/expired|used/);
    expect((await beginLogin("fm@crawlers.in", "Green-Ledger-Pass-7", db, at())).status).toBe("NEEDS_TOTP_SETUP");

    const accountant = { userId, role: "ACCOUNTANT" as const, companyId };
    await expect(createInvitation(accountant, { email: "z@crawlers.in", name: "Z", role: "ACCOUNTANT" }, db, at())).rejects.toThrow(/Permission/);
    await expect(createInvitation(founder, { email: "x@crawlers.in", name: "X", role: "FOUNDER" }, db, at())).rejects.toThrow(/one founder/);
  });

  it("reset link replaces password and authenticator and ends old sessions", async () => {
    const founder = { userId: founderId, role: "FOUNDER" as const, companyId };
    const fm = await db.user.findUniqueOrThrow({ where: { email: "fm@crawlers.in" } });
    const sess = await createSession(fm.id, {}, db, at());
    const { token } = await createInvitation(founder, { email: "fm@crawlers.in", name: "Asha", role: "FINANCE_MANAGER", purpose: "RESET" }, db, at());
    await acceptInvitation(token, "Fresh-Ledger-Pass-8", db, at());
    expect(await getSessionUserId(sess.token, db, at())).toBeNull();
    expect((await beginLogin("fm@crawlers.in", "Fresh-Ledger-Pass-8", db, at())).status).toBe("NEEDS_TOTP_SETUP");
  });

  it("invite links expire after 72 hours", async () => {
    const founder = { userId: founderId, role: "FOUNDER" as const, companyId };
    const { token } = await createInvitation(founder, { email: "late@crawlers.in", name: "Late", role: "ACCOUNTANT" }, db, at());
    await expect(acceptInvitation(token, "Green-Ledger-Pass-7", db, new Date(t + 73 * 3_600_000))).rejects.toThrow(/expired/);
  });
});
