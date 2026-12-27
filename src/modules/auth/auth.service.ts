import { BusinessError } from "@/lib/errors";
/**
 * Authentication service: password → Google Authenticator code → session.
 *
 *   1. beginLogin(email, password)      → NEEDS_TOTP | NEEDS_TOTP_SETUP | INVALID | LOCKED
 *   2a. startTotpSetup / confirmTotpSetup (first login: scan QR, enter code, get recovery codes)
 *   2b. verifySecondFactor(code)        → 6-digit code or a recovery code
 *   3. createSession                    → random token in an httpOnly cookie
 *
 * All functions take `db` so they can be tested against a real database.
 */
import type { PrismaClient, Role } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { decryptSecret, encryptSecret, randomToken, sha256 } from "@/lib/auth/crypto";
import { checkPasswordStrength, hashPassword, verifyPassword } from "@/lib/auth/password";
import { generateTotpSecret, otpauthUrl, verifyTotp } from "@/lib/auth/totp";
import { generateRecoveryCodes, hashRecoveryCode, looksLikeRecoveryCode } from "@/lib/auth/recovery";
import { assertCan, type Actor } from "@/lib/permissions";
import { writeAudit } from "@/modules/audit/audit";

export const AUTH_POLICY = {
  maxFailedAttempts: 5,
  lockMinutes: 15,
  sessionAbsoluteHours: 12,
  sessionIdleMinutes: 120,
  inviteHours: 72,
  issuer: "Crawlers Finance OS",
};

export class AuthError extends BusinessError {}

const normEmail = (e: string) => e.trim().toLowerCase();
const minutesFromNow = (m: number, now: Date) => new Date(now.getTime() + m * 60_000);

// ---------------------------------------------------------------------------
// Step 1: password
// ---------------------------------------------------------------------------

export type LoginStep =
  | { status: "NEEDS_TOTP"; userId: string }
  | { status: "NEEDS_TOTP_SETUP"; userId: string }
  | { status: "INVALID" }
  | { status: "LOCKED"; until: Date };

export async function beginLogin(email: string, password: string, db: PrismaClient = prisma, now = new Date()): Promise<LoginStep> {
  const user = await db.user.findUnique({ where: { email: normEmail(email) } });
  if (user?.lockedUntil && user.lockedUntil > now) {
    return { status: "LOCKED", until: user.lockedUntil };
  }
  const ok = await verifyPassword(password, user?.passwordHash);
  if (!user || !ok) {
    if (user) await recordFailure(user.id, db, now);
    return { status: "INVALID" };
  }
  const active = await db.companyUser.count({ where: { userId: user.id, status: "ACTIVE" } });
  if (active === 0) return { status: "INVALID" };
  return user.totpEnabledAt ? { status: "NEEDS_TOTP", userId: user.id } : { status: "NEEDS_TOTP_SETUP", userId: user.id };
}

async function recordFailure(userId: string, db: PrismaClient, now: Date) {
  const u = await db.user.update({ where: { id: userId }, data: { failedLoginCount: { increment: 1 } } });
  if (u.failedLoginCount >= AUTH_POLICY.maxFailedAttempts) {
    await db.user.update({
      where: { id: userId },
      data: { lockedUntil: minutesFromNow(AUTH_POLICY.lockMinutes, now), failedLoginCount: 0 },
    });
  }
}

// ---------------------------------------------------------------------------
// Step 2a: first-time Authenticator setup
// ---------------------------------------------------------------------------

export async function startTotpSetup(userId: string, db: PrismaClient = prisma) {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  if (user.totpEnabledAt) throw new AuthError("Authenticator is already set up");
  // Reuse the pending secret on page refresh so an already-scanned QR stays valid.
  const secret = user.totpPendingEnc ? decryptSecret(user.totpPendingEnc) : generateTotpSecret();
  if (!user.totpPendingEnc) {
    await db.user.update({ where: { id: userId }, data: { totpPendingEnc: encryptSecret(secret) } });
  }
  return { secret, url: otpauthUrl({ issuer: AUTH_POLICY.issuer, account: user.email, secretBase32: secret }) };
}

/** Confirms the first code from the app. Returns recovery codes — shown ONCE. */
export async function confirmTotpSetup(userId: string, code: string, db: PrismaClient = prisma, now = new Date()) {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  if (!user.totpPendingEnc) throw new AuthError("Start the Authenticator setup again");
  const step = verifyTotp({ secretBase32: decryptSecret(user.totpPendingEnc), code, now: now.getTime() });
  if (step === null) {
    await recordFailure(userId, db, now);
    throw new AuthError("That code didn't match. Check the time on your phone and try the newest code.");
  }
  const codes = generateRecoveryCodes();
  await db.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: {
        totpSecretEnc: user.totpPendingEnc,
        totpPendingEnc: null,
        totpEnabledAt: now,
        totpLastStep: BigInt(step),
        failedLoginCount: 0,
      },
    });
    await tx.recoveryCode.deleteMany({ where: { userId } });
    await tx.recoveryCode.createMany({ data: codes.map((c) => ({ userId, codeHash: hashRecoveryCode(c) })) });
    await auditForUser(tx as unknown as PrismaClient, userId, "auth.totpEnabled");
  });
  return codes;
}

// ---------------------------------------------------------------------------
// Step 2b: 6-digit code (or recovery code)
// ---------------------------------------------------------------------------

export async function verifySecondFactor(
  userId: string,
  input: string,
  db: PrismaClient = prisma,
  now = new Date(),
): Promise<{ ok: true; usedRecoveryCode: boolean; recoveryCodesLeft?: number } | { ok: false; locked?: Date }> {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  if (user.lockedUntil && user.lockedUntil > now) return { ok: false, locked: user.lockedUntil };
  if (!user.totpSecretEnc) return { ok: false };

  if (looksLikeRecoveryCode(input)) {
    const rc = await db.recoveryCode.findFirst({ where: { userId, usedAt: null, codeHash: hashRecoveryCode(input) } });
    if (rc) {
      // updateMany with usedAt: null makes the code single-use even under a race.
      const res = await db.recoveryCode.updateMany({ where: { id: rc.id, usedAt: null }, data: { usedAt: now } });
      if (res.count === 1) {
        await db.user.update({ where: { id: userId }, data: { failedLoginCount: 0 } });
        await auditForUser(db, userId, "auth.recoveryCodeUsed");
        const left = await db.recoveryCode.count({ where: { userId, usedAt: null } });
        return { ok: true, usedRecoveryCode: true, recoveryCodesLeft: left };
      }
    }
  } else {
    const step = verifyTotp({
      secretBase32: decryptSecret(user.totpSecretEnc),
      code: input,
      now: now.getTime(),
      lastUsedStep: user.totpLastStep === null ? null : Number(user.totpLastStep),
    });
    if (step !== null) {
      // Compare-and-set on the last step: a code can never be replayed.
      const res = await db.user.updateMany({
        where: { id: userId, OR: [{ totpLastStep: null }, { totpLastStep: { lt: BigInt(step) } }] },
        data: { totpLastStep: BigInt(step), failedLoginCount: 0 },
      });
      if (res.count === 1) return { ok: true, usedRecoveryCode: false };
    }
  }
  await recordFailure(userId, db, now);
  return { ok: false };
}

// ---------------------------------------------------------------------------
// Step 3: sessions
// ---------------------------------------------------------------------------

export async function createSession(
  userId: string,
  meta: { ip?: string | null; userAgent?: string | null } = {},
  db: PrismaClient = prisma,
  now = new Date(),
) {
  const token = randomToken();
  const expiresAt = new Date(now.getTime() + AUTH_POLICY.sessionAbsoluteHours * 3_600_000);
  await db.session.create({
    data: { userId, tokenHash: sha256(token), expiresAt, lastSeenAt: now, ipAddress: meta.ip ?? null, userAgent: meta.userAgent?.slice(0, 300) ?? null },
  });
  await db.user.update({ where: { id: userId }, data: { lastLoginAt: now, failedLoginCount: 0, lockedUntil: null } });
  await auditForUser(db, userId, "auth.login", meta.ip);
  return { token, expiresAt };
}

/** Returns the user id for a valid session, sliding the idle timer. */
export async function getSessionUserId(token: string | undefined, db: PrismaClient = prisma, now = new Date()) {
  if (!token) return null;
  const s = await db.session.findUnique({ where: { tokenHash: sha256(token) } });
  if (!s || s.revokedAt || s.expiresAt <= now) return null;
  if (now.getTime() - s.lastSeenAt.getTime() > AUTH_POLICY.sessionIdleMinutes * 60_000) return null;
  if (now.getTime() - s.lastSeenAt.getTime() > 5 * 60_000) {
    await db.session.update({ where: { id: s.id }, data: { lastSeenAt: now } });
  }
  return s.userId;
}

export async function revokeSession(token: string | undefined, db: PrismaClient = prisma) {
  if (!token) return;
  await db.session.updateMany({ where: { tokenHash: sha256(token), revokedAt: null }, data: { revokedAt: new Date() } });
}

export async function revokeAllSessions(userId: string, db: PrismaClient = prisma) {
  await db.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
}

// ---------------------------------------------------------------------------
// First run: create the company and the founder account
// ---------------------------------------------------------------------------

export async function isSetupComplete(db: PrismaClient = prisma) {
  return (await db.company.count()) > 0;
}

export async function bootstrapFounder(
  input: { setupToken: string; name: string; email: string; password: string },
  db: PrismaClient = prisma,
) {
  const expected = process.env.SETUP_TOKEN;
  if (!expected || expected.length < 16) throw new AuthError("SETUP_TOKEN is not configured on the server");
  if (input.setupToken !== expected) throw new AuthError("Setup token is incorrect");
  const email = normEmail(input.email);
  const problems = checkPasswordStrength(input.password, email);
  if (problems.length) throw new AuthError(problems.join(". "));
  if (!input.name.trim()) throw new AuthError("Enter your name");
  const passwordHash = await hashPassword(input.password);

  return db.$transaction(async (tx) => {
    if ((await tx.company.count()) > 0) throw new AuthError("Setup has already been completed");
    const company = await tx.company.create({
      data: { name: "Crawlers Technologies", legalName: "Crawlers Technologies Pvt. Ltd.", stateCode: "29", settings: { create: {} } },
    });
    const user = await tx.user.create({ data: { name: input.name.trim(), email, passwordHash, passwordChangedAt: new Date() } });
    await tx.companyUser.create({ data: { companyId: company.id, userId: user.id, role: "FOUNDER" } });
    await writeAudit(tx, { companyId: company.id, userId: user.id, action: "company.bootstrap", entityType: "Company", entityId: company.id });
    return { userId: user.id, companyId: company.id };
  });
}

// ---------------------------------------------------------------------------
// Invites & password resets (no email provider yet: the founder shares the link)
// ---------------------------------------------------------------------------

export async function createInvitation(
  actor: Actor & { companyId: string },
  input: { email: string; name: string; role: Role; purpose?: "INVITE" | "RESET" },
  db: PrismaClient = prisma,
  now = new Date(),
) {
  assertCan(actor, "team.manage");
  const email = normEmail(input.email);
  const purpose = input.purpose ?? "INVITE";
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new AuthError("Enter a valid email");
  if (purpose === "INVITE" && input.role === "FOUNDER") throw new AuthError("There can only be one founder account");

  const existing = await db.companyUser.findFirst({ where: { companyId: actor.companyId, user: { email } } });
  if (purpose === "INVITE" && existing) throw new AuthError("This person is already a member");
  if (purpose === "RESET" && !existing) throw new AuthError("No member with this email");

  const token = randomToken();
  await db.invitation.updateMany({
    where: { companyId: actor.companyId, email, acceptedAt: null, revokedAt: null },
    data: { revokedAt: now },
  });
  const inv = await db.invitation.create({
    data: {
      companyId: actor.companyId,
      email,
      name: input.name.trim() || email,
      role: existing?.role ?? input.role,
      purpose,
      tokenHash: sha256(token),
      invitedById: actor.userId,
      expiresAt: new Date(now.getTime() + AUTH_POLICY.inviteHours * 3_600_000),
    },
  });
  await writeAudit(db, {
    companyId: actor.companyId, userId: actor.userId, action: purpose === "RESET" ? "member.reset" : "member.invite",
    entityType: "Invitation", entityId: inv.id, newValues: { email, role: inv.role },
  });
  return { token, invitation: inv };
}

export async function findInvitation(token: string, db: PrismaClient = prisma, now = new Date()) {
  const inv = await db.invitation.findUnique({ where: { tokenHash: sha256(token) } });
  if (!inv || inv.acceptedAt || inv.revokedAt || inv.expiresAt <= now) return null;
  return inv;
}

/**
 * Accepting sets the password and (for resets) clears the old Authenticator,
 * so the person scans a fresh QR code. All their old sessions are ended.
 */
export async function acceptInvitation(token: string, password: string, db: PrismaClient = prisma, now = new Date()) {
  const inv = await findInvitation(token, db, now);
  if (!inv) throw new AuthError("This link has expired or was already used. Ask the founder for a new one.");
  const problems = checkPasswordStrength(password, inv.email);
  if (problems.length) throw new AuthError(problems.join(". "));
  const passwordHash = await hashPassword(password);

  return db.$transaction(async (tx) => {
    const claimed = await tx.invitation.updateMany({ where: { id: inv.id, acceptedAt: null }, data: { acceptedAt: now } });
    if (claimed.count !== 1) throw new AuthError("This link was already used");
    const user = await tx.user.upsert({
      where: { email: inv.email },
      update: {
        passwordHash, passwordChangedAt: now, totpSecretEnc: null, totpPendingEnc: null, totpEnabledAt: null,
        totpLastStep: null, failedLoginCount: 0, lockedUntil: null,
      },
      create: { email: inv.email, name: inv.name, passwordHash, passwordChangedAt: now },
    });
    await tx.recoveryCode.deleteMany({ where: { userId: user.id } });
    await tx.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: now } });
    await tx.companyUser.upsert({
      where: { companyId_userId: { companyId: inv.companyId, userId: user.id } },
      update: { status: "ACTIVE" },
      create: { companyId: inv.companyId, userId: user.id, role: inv.role },
    });
    await writeAudit(tx, {
      companyId: inv.companyId, userId: user.id, action: inv.purpose === "RESET" ? "auth.passwordReset" : "member.joined",
      entityType: "User", entityId: user.id,
    });
    return { userId: user.id };
  });
}

// ---------------------------------------------------------------------------

async function auditForUser(db: PrismaClient, userId: string, action: "auth.login" | "auth.totpEnabled" | "auth.recoveryCodeUsed", ip?: string | null) {
  const m = await db.companyUser.findFirst({ where: { userId }, orderBy: { createdAt: "asc" } });
  if (!m) return;
  await writeAudit(db, { companyId: m.companyId, userId, action, entityType: "User", entityId: userId, ipAddress: ip });
}
