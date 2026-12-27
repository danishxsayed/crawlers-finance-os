/**
 * Middleman commission + authorised signature against PostgreSQL.
 * Your example: our price ₹10,000 + agent 30% → client price ₹13,000.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createClient } from "@/modules/clients/client.service";
import { activateProject, createProject } from "@/modules/projects/project.service";
import { approveAndIssueInvoice, saveDraftInvoice, submitInvoice } from "@/modules/invoices/invoice.service";
import { recordPayment } from "@/modules/payments/payment.service";
import { decideExpense } from "@/modules/expenses/expense.service";
import { saveAccount } from "@/modules/transactions/transaction.service";
import { commissionStatus, parseCommissionInput, requestPayout, setProjectCommission } from "@/modules/commissions/commission.service";
import { projectProfitability } from "@/modules/reports/report.service";
import { saveSignature } from "@/modules/settings/settings.service";
import { invoicePdf } from "@/modules/invoices/invoice.pdf";

const url = process.env.TEST_DATABASE_URL;
const sfx = Math.random().toString(36).slice(2, 7);
const d = (s: string) => new Date(s + "T00:00:00Z");
const n = (x: { toString(): string }) => Number(x.toString());

describe.skipIf(!url)("agent commission", () => {
  const db = new PrismaClient({ datasourceUrl: url });
  let founder = { userId: "", role: "FOUNDER" as const, companyId: "" };
  let fm = { userId: "", role: "FINANCE_MANAGER" as const, companyId: "" };
  let projectId = "", clientId = "", bank = "";

  const invoiceAndPay = async (amount: string, utr: string) => {
    const inv = await saveDraftInvoice(fm, { documentType: "TAX_INVOICE", clientId, projectId, invoiceDate: "2026-12-01", dueDate: "2027-01-31", lines: [{ description: "Work", quantity: "1", unitPrice: amount, gstRate: "18" }] }, undefined, db);
    await submitInvoice(fm, inv.id, db);
    await approveAndIssueInvoice(founder, inv.id, db, d("2026-12-01"));
    const total = (await db.invoice.findUniqueOrThrow({ where: { id: inv.id } })).totalAmount.toString();
    await recordPayment(fm, { clientId, paymentDate: "2026-12-05", amountReceived: total, tdsAmount: "0", paymentMethod: "BANK_TRANSFER", transactionRef: utr + sfx, financialAccountId: bank, allocations: [{ invoiceId: inv.id, amount: total }] }, db);
    return inv.id;
  };

  beforeAll(async () => {
    const company = await db.company.create({ data: { name: "C " + sfx, legalName: "Crawlers Technologies Pvt. Ltd.", gstin: "29AAACC1234F1Z5", stateCode: "29", settings: { create: {} } } });
    const mk = async (nm: string, role: "FOUNDER" | "FINANCE_MANAGER") => {
      const u = await db.user.create({ data: { name: nm, email: `${nm}-${sfx}@x.in` } });
      await db.companyUser.create({ data: { companyId: company.id, userId: u.id, role } });
      return { userId: u.id, role, companyId: company.id };
    };
    founder = (await mk("f", "FOUNDER")) as typeof founder;
    fm = (await mk("m", "FINANCE_MANAGER")) as typeof fm;
    clientId = (await createClient(fm, { clientName: "Acme", clientType: "BUSINESS", gstTreatment: "UNREGISTERED", country: "IN", stateCode: "29" }, db)).id;
    const p = await createProject(fm, { clientId, projectCode: "AG" + sfx, projectName: "Agent project", projectType: "WEBSITE_DEVELOPMENT", billingType: "MILESTONE", contractValue: "13000", startDate: "2026-12-01", milestones: [{ milestoneName: "Build", amount: "13000", isFinal: true }] }, db);
    projectId = p.id;
    await activateProject(founder, projectId, db);
    bank = (await saveAccount(founder, { accountName: "Bank", accountType: "CURRENT", openingBalance: "100000", openingDate: "2026-04-01" }, undefined, db)).id;
  });
  afterAll(() => db.$disconnect());

  it("splits the client price and creates the agent", async () => {
    await setProjectCommission(fm, projectId, parseCommissionInput({ commissionEnabled: "1", agentName: "Ravi", commissionMode: "PERCENT", commissionValue: "30" }), db);
    const s = (await commissionStatus(fm, projectId, db))!;
    expect([n(s.clientPrice), n(s.ourPrice), n(s.commission), n(s.due)]).toEqual([13000, 10000, 3000, 0]);
    expect(s.agent.name).toBe("Ravi");
    await expect(requestPayout(founder, projectId, { amount: "100", payoutDate: "2026-12-06" }, db)).rejects.toThrow();
  });

  it("client pays 30% (+GST) → agent due 30% of commission = ₹900", async () => {
    await invoiceAndPay("3900", "U1");
    const s = (await commissionStatus(fm, projectId, db))!;
    expect([n(s.received), n(s.paidPercent), n(s.due), n(s.available)]).toEqual([3900, 30, 900, 900]); // GST excluded
    await expect(requestPayout(founder, projectId, { amount: "901", payoutDate: "2026-12-06", financialAccountId: bank }, db)).rejects.toThrow(/At most/);
    const r = await requestPayout(founder, projectId, { amount: "900", payoutDate: "2026-12-06", financialAccountId: bank, paymentMethod: "UPI" }, db);
    expect(r.paid).toBe(true);
    const ex = await db.expense.findUniqueOrThrow({ where: { id: r.expenseId }, include: { allocations: true, category: true, vendor: true } });
    expect([ex.category.name, ex.vendor?.name, ex.paymentStatus, ex.allocations[0].projectId]).toEqual(["Agent Commission", "Ravi", "PAID", projectId]);
    expect(n((await commissionStatus(fm, projectId, db))!.available)).toBe(0);
    // commission is a project cost
    const prof = await projectProfitability(fm, { from: d("2026-12-01"), to: d("2026-12-31") }, db);
    expect(n(prof.rows.find((x) => x.id === projectId)!.directCosts)).toBe(900);
  });

  it("finance manager's payout waits for approval; can't remove commission once paid", async () => {
    await invoiceAndPay("3900", "U2"); // now 60%
    const r = await requestPayout(fm, projectId, { amount: "900", payoutDate: "2026-12-07" }, db);
    expect(r.paid).toBe(false);
    let s = (await commissionStatus(fm, projectId, db))!;
    expect([n(s.due), n(s.paid), n(s.waiting), n(s.available)]).toEqual([1800, 900, 900, 0]);
    await decideExpense(founder, r.expenseId, false, "wrong amount", db); // rejected → available again
    s = (await commissionStatus(fm, projectId, db))!;
    expect(n(s.available)).toBe(900);
    await expect(setProjectCommission(founder, projectId, parseCommissionInput({ commissionEnabled: "0" }), db)).rejects.toThrow(/can't be removed/);
    await expect(setProjectCommission(founder, projectId, parseCommissionInput({ commissionEnabled: "1", agentName: "Ravi", commissionMode: "AMOUNT", commissionValue: "500" }), db)).rejects.toThrow();
  });

  it("custom steps", async () => {
    const s0 = (await commissionStatus(fm, projectId, db))!;
    await setProjectCommission(founder, projectId, parseCommissionInput({
      commissionEnabled: "1", agentId: s0.agent.id, commissionMode: "AMOUNT", commissionValue: "3000", payoutRule: "STEPS",
      payoutStepsJson: JSON.stringify([{ atPercent: "50", payPercent: "50" }, { atPercent: "100", payPercent: "100" }]),
    }), db);
    const s = (await commissionStatus(fm, projectId, db))!;
    expect([n(s.due), n(s.available)]).toEqual([1500, 600]); // 60% paid → 50% step; 900 already paid
    expect(() => parseCommissionInput({ commissionEnabled: "1", agentName: "X", commissionMode: "PERCENT", commissionValue: "30", payoutRule: "STEPS", payoutStepsJson: "[]" })).toThrow();
  });

  it("signature is printed on the invoice PDF", async () => {
    const png = readFileSync(path.join(process.cwd(), "src/modules/__tests__/fixtures/signature.png"));
    const inv = await db.invoice.findFirstOrThrow({ where: { companyId: founder.companyId, invoiceNumber: { not: null } } });
    const images = async () => ((await invoicePdf(fm, inv.id, db))!.buffer.toString("latin1").match(/\/Subtype \/Image/g) ?? []).length;
    const before = await images();
    await expect(saveSignature(founder, { bytes: Buffer.from("not an image") }, true, db)).rejects.toThrow(/PNG or JPG/);
    await saveSignature(founder, { bytes: png }, true, db);
    expect(await images()).toBeGreaterThan(before);
    // one-page invoice stays one page (the footer used to push a blank second page)
    const pdf = (await invoicePdf(fm, inv.id, db))!.buffer.toString("latin1");
    expect((pdf.match(/\/Type \/Page[^s]/g) ?? []).length).toBe(1);
  });
});
