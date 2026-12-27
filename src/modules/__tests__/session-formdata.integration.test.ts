/**
 * Who is signed in (cookie → session → member), the sign-in cookies themselves,
 * and the data the invoice/expense forms load. next/headers is replaced by an
 * in-memory cookie jar.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { makeCompany, TEST_URL } from "@/test/fixtures";

// The app's shared prisma client is built at import time, so point it at the test DB first.
vi.hoisted(() => { if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL; });

const jar = new Map<string, { value: string; opts?: Record<string, unknown> }>();
const hdrs = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k)!.value } : undefined),
    set: (k: string, value: string, opts?: Record<string, unknown>) => jar.set(k, { value, opts }),
    delete: (k: string) => jar.delete(k),
  }),
  headers: async () => ({ get: (k: string) => hdrs.get(k.toLowerCase()) ?? null }),
}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); } }));

describe.skipIf(!TEST_URL)("sessions and form data", () => {
  const db = new PrismaClient({ datasourceUrl: TEST_URL });
  let t: Awaited<ReturnType<typeof makeCompany>>;
  let cookies: typeof import("@/lib/auth/cookies");
  let context: typeof import("@/lib/auth/context");
  let auth: typeof import("@/modules/auth/auth.service");
  beforeAll(async () => {
    process.env.AUTH_SECRET ??= "test-secret-0123456789abcdef0123456789abcdef";
    cookies = await import("@/lib/auth/cookies");
    context = await import("@/lib/auth/context");
    auth = await import("@/modules/auth/auth.service");
    t = await makeCompany(db, "S");
  });
  afterAll(() => db.$disconnect());

  it("cookies: session is httpOnly + lax; pending proof round-trips and is tamper-proof", async () => {
    await cookies.setSessionCookie("tok123", new Date(Date.now() + 3_600_000));
    expect(await cookies.readSessionCookie()).toBe("tok123");
    expect(jar.get(cookies.SESSION_COOKIE)!.opts).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/" });
    await cookies.setPending("user-1", "verify");
    expect(await cookies.readPending()).toEqual(expect.objectContaining({ uid: "user-1", stage: "verify" }));
    jar.set(cookies.PENDING_COOKIE, { value: jar.get(cookies.PENDING_COOKIE)!.value + "x" });
    expect(await cookies.readPending()).toBeNull();
    await cookies.clearAuthCookies();
    expect(await cookies.readSessionCookie()).toBeUndefined();
    hdrs.set("x-forwarded-for", "192.168.1.20, 10.0.0.1");
    hdrs.set("user-agent", "Safari");
    expect(await cookies.requestMeta()).toEqual({ ip: "192.168.1.20", userAgent: "Safari" });
  });

  it("signed-out users go to /login; 2FA must be on; role checks apply", async () => {
    await expect(context.requireActor()).rejects.toThrow("REDIRECT /login");
    const { token } = await auth.createSession(t.acc.userId, {}, db);
    jar.set(cookies.SESSION_COOKIE, { value: token });
    expect(await context.getActor()).toBeNull(); // no 2FA yet
    await db.user.update({ where: { id: t.acc.userId }, data: { totpEnabledAt: new Date() } });
    const me = await context.requireActor();
    expect([me.companyId, me.role, me.name]).toEqual([t.company.id, "ACCOUNTANT", "Accountant"]);
    await expect(context.requireActor("settings.manage")).rejects.toThrow("REDIRECT /no-access");
    await auth.revokeSession(token, db);
    expect(await context.getActor()).toBeNull();
  });

  it("invoice form: active clients/projects, milestones marked billed, issued invoices", async () => {
    const { invoiceFormData } = await import("@/modules/invoices/invoice.formdata");
    const p = await t.project("20000", [{ milestoneName: "Advance", amount: "5000" }, { milestoneName: "Delivery", amount: "15000", isFinal: true }]);
    const inv = await t.invoice("5000", { projectId: p.id, milestoneId: p.milestones[0].id });
    const f = await invoiceFormData(t.company.id);
    expect(f.clients.map((c) => c.clientName)).toEqual(["Danish"]);
    const fp = f.projects.find((x) => x.id === p.id)!;
    expect(fp.milestones.map((m) => [m.milestoneName, m.billed])).toEqual([["Advance", true], ["Delivery", false]]);
    expect(f.issuedInvoices.map((i) => i.id)).toContain(inv.id);
    expect(f.company.stateCode).toBe("29");
    // editing that invoice frees its own milestone
    const own = await invoiceFormData(t.company.id, inv.id);
    expect(own.projects.find((x) => x.id === p.id)!.milestones[0].billed).toBe(false);
  });

  it("expense form: restricted categories hidden from accountants", async () => {
    const { expenseFormData } = await import("@/modules/expenses/expense.formdata");
    await db.expenseCategory.create({ data: { companyId: t.company.id, name: "Founder Personal", isRestricted: true } }).catch(() => undefined);
    const restricted = (await db.expenseCategory.findMany({ where: { companyId: t.company.id, isRestricted: true } })).map((c) => c.name);
    expect(restricted.length).toBeGreaterThan(0);
    const accF = await expenseFormData({ ...t.acc, companyId: t.company.id });
    const fF = await expenseFormData({ ...t.founder, companyId: t.company.id });
    for (const r of restricted) {
      expect(accF.categories.map((c) => c.name)).not.toContain(r);
      expect(fF.categories.map((c) => c.name)).toContain(r);
    }
    expect(Number(accF.threshold)).toBeGreaterThan(0);
  });
});
