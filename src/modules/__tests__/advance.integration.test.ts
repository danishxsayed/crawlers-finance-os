/**
 * Non-refundable advances: earned as soon as the advance invoice is fully paid.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { createClient } from "@/modules/clients/client.service";
import { activateProject, createProject } from "@/modules/projects/project.service";
import { confirmMilestone, markMilestoneComplete } from "@/modules/projects/milestone.service";
import { approveAndIssueInvoice, saveDraftInvoice, submitInvoice } from "@/modules/invoices/invoice.service";
import { recordPayment, voidPayment } from "@/modules/payments/payment.service";
import { saveAccount } from "@/modules/transactions/transaction.service";
import { earnHeldPaidAdvances } from "@/modules/projects/advance.service";

const url = process.env.TEST_DATABASE_URL;
const sfx = Math.random().toString(36).slice(2, 7);
const d = (s: string) => new Date(s + "T00:00:00Z");

describe.skipIf(!url)("non-refundable advances", () => {
  const db = new PrismaClient({ datasourceUrl: url });
  let founder = { userId: "", role: "FOUNDER" as const, companyId: "" };
  let fm = { userId: "", role: "FINANCE_MANAGER" as const, companyId: "" };
  let clientId = "", bank = "";
  let n = 0;

  const project = async () => {
    const p = await createProject(fm, { clientId, projectCode: `AD${sfx}${n++}`, projectName: "Site " + n, projectType: "WEBSITE_DEVELOPMENT", billingType: "MILESTONE", contractValue: "200000", startDate: "2026-12-01",
      milestones: [{ milestoneName: "Advance", amount: "50000", isBillingOnly: true }, { milestoneName: "Build", amount: "50000" }, { milestoneName: "Final", amount: "100000", isFinal: true }] }, db);
    await activateProject(founder, p.id, db);
    return db.project.findUniqueOrThrow({ where: { id: p.id }, include: { milestones: { orderBy: { sequence: "asc" } } } });
  };
  const billAndPay = async (projectId: string, milestoneId: string, amount: string, pay: string) => {
    const inv = await saveDraftInvoice(fm, { documentType: "ADVANCE_INVOICE", clientId, projectId, invoiceDate: "2026-12-02", dueDate: "2026-12-20", lines: [{ description: "Advance", quantity: "1", unitPrice: amount, gstRate: "0", milestoneId }] }, undefined, db);
    await submitInvoice(fm, inv.id, db);
    await approveAndIssueInvoice(founder, inv.id, db, d("2026-12-02"));
    const pmt = await recordPayment(fm, { clientId, paymentDate: "2026-12-05", amountReceived: pay, tdsAmount: "0", paymentMethod: "CASH", financialAccountId: bank, allocations: [{ invoiceId: inv.id, amount: pay }] }, db);
    return pmt.id;
  };
  const earned = async (projectId: string) => (await db.revenueEntry.findMany({ where: { projectId } })).reduce((a, e) => a + Number(e.amount), 0);

  beforeAll(async () => {
    const company = await db.company.create({ data: { name: "A " + sfx, legalName: "Crawlers", gstin: "29AAACC1234F1Z5", stateCode: "29", settings: { create: {} } } });
    const mk = async (nm: string, role: "FOUNDER" | "FINANCE_MANAGER") => {
      const u = await db.user.create({ data: { name: nm, email: `${nm}-${sfx}@x.in` } });
      await db.companyUser.create({ data: { companyId: company.id, userId: u.id, role } });
      return { userId: u.id, role, companyId: company.id };
    };
    founder = (await mk("f", "FOUNDER")) as typeof founder;
    fm = (await mk("m", "FINANCE_MANAGER")) as typeof fm;
    clientId = (await createClient(fm, { clientName: "Danish", clientType: "BUSINESS", gstTreatment: "UNREGISTERED", country: "IN", stateCode: "29" }, db)).id;
    bank = (await saveAccount(founder, { accountName: "Cash box", accountType: "CASH", openingBalance: "0", openingDate: "2026-04-01" }, undefined, db)).id;
  });
  afterAll(() => db.$disconnect());

  it("is on by default: paying the advance in full earns it; final then earns only its own amount", async () => {
    const p = await project();
    const [adv, build, fin] = p.milestones;
    await billAndPay(p.id, adv.id, "50000", "20000"); // part paid → still held
    expect((await db.projectMilestone.findUniqueOrThrow({ where: { id: adv.id } })).status).toBe("PENDING");
    const inv = await db.invoice.findFirstOrThrow({ where: { projectId: p.id } });
    await recordPayment(fm, { clientId, paymentDate: "2026-12-06", amountReceived: "30000", tdsAmount: "0", paymentMethod: "CASH", financialAccountId: bank, allocations: [{ invoiceId: inv.id, amount: "30000" }] }, db);
    expect((await db.projectMilestone.findUniqueOrThrow({ where: { id: adv.id } })).status).toBe("CONFIRMED");
    const e = await db.revenueEntry.findFirstOrThrow({ where: { milestoneId: adv.id } });
    expect([e.source, Number(e.amount), e.earnedOn.toISOString().slice(0, 10)]).toEqual(["ADVANCE_RELEASE", 50000, "2026-12-06"]);
    for (const m of [build, fin]) {
      await markMilestoneComplete(fm, m.id, db);
      await confirmMilestone(founder, m.id, d("2026-12-10"), db);
    }
    expect(await earned(p.id)).toBe(200000); // advance counted once, not again at final delivery
  });

  it("voiding the payment puts the advance back to held", async () => {
    const p = await project();
    const adv = p.milestones[0];
    const paymentId = await billAndPay(p.id, adv.id, "50000", "50000");
    expect(await earned(p.id)).toBe(50000);
    await voidPayment(founder, paymentId, "entered twice", db, new Date("2026-12-07T10:00:00Z"));
    expect((await db.projectMilestone.findUniqueOrThrow({ where: { id: adv.id } })).status).toBe("PENDING");
    expect(await earned(p.id)).toBe(0);
  });

  it("when switched off, advances stay held; switching on earns paid ones", async () => {
    await db.companySettings.update({ where: { companyId: founder.companyId }, data: { nonRefundableAdvance: false } });
    const p = await project();
    const adv = p.milestones[0];
    await billAndPay(p.id, adv.id, "50000", "50000");
    expect(await earned(p.id)).toBe(0);
    await db.companySettings.update({ where: { companyId: founder.companyId }, data: { nonRefundableAdvance: true } });
    expect(await earnHeldPaidAdvances(founder, p.id, db)).toBe(1);
    expect(await earned(p.id)).toBe(50000);
  });
});

describe.skipIf(!url)("archiving projects", () => {
  const db = new PrismaClient({ datasourceUrl: url });
  afterAll(() => db.$disconnect());
  it("unused projects archive; projects with money must be completed/cancelled first; archived are hidden from the list", async () => {
    const { archiveProject, listProjects } = await import("@/modules/projects/project.service");
    const cu = await db.companyUser.findFirstOrThrow({ where: { role: "FOUNDER", company: { name: { startsWith: "A " } } }, orderBy: { createdAt: "desc" } });
    const founder = { userId: cu.userId, role: "FOUNDER" as const, companyId: cu.companyId };
    const withMoney = await db.project.findFirstOrThrow({ where: { companyId: cu.companyId, revenueEntries: { some: {} }, status: "ACTIVE" } });
    await expect(archiveProject(founder, withMoney.id, true, db)).rejects.toThrow(/completed or cancel/);
    const client = await db.client.findFirstOrThrow({ where: { companyId: cu.companyId } });
    const { createProject } = await import("@/modules/projects/project.service");
    const empty = await createProject(founder, { clientId: client.id, projectCode: "ARC" + Date.now(), projectName: "Test project", projectType: "WEBSITE_DEVELOPMENT", billingType: "MILESTONE", contractValue: "1000", startDate: "2026-12-01", milestones: [{ milestoneName: "All", amount: "1000", isFinal: true }] }, db);
    await archiveProject(founder, empty.id, true, db);
    expect((await listProjects(founder, {}, db)).some((p) => p.id === empty.id)).toBe(false);
    expect((await listProjects(founder, { status: "ARCHIVED" }, db)).some((p) => p.id === empty.id)).toBe(true);
    await archiveProject(founder, empty.id, false, db);
    expect((await listProjects(founder, {}, db)).some((p) => p.id === empty.id)).toBe(true);
  });
});
