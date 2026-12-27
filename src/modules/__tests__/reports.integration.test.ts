/**
 * Phase 5 against PostgreSQL: the numbers on the dashboard and in reports tie
 * out to the source records (one small company, end to end).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { createClient } from "@/modules/clients/client.service";
import { activateProject, createProject } from "@/modules/projects/project.service";
import { confirmMilestone, markMilestoneComplete } from "@/modules/projects/milestone.service";
import { approveAndIssueInvoice, saveDraftInvoice, submitInvoice } from "@/modules/invoices/invoice.service";
import { recordPayment } from "@/modules/payments/payment.service";
import { decideExpense, ensureExpenseCategories, markExpensePaid, saveDraftExpense, submitExpense } from "@/modules/expenses/expense.service";
import { recordTransaction, saveAccount, transferBetweenAccounts } from "@/modules/transactions/transaction.service";
import { closePeriod, reopenPeriod } from "@/modules/periods/periods";
import { buildReport } from "@/modules/reports/report.tables";
import { toCsv, toPdf, toXlsx } from "@/lib/export/tables";
import { cashFlowReport, dashboardKpis, expenseBreakdown, monthlyReport, monthlySeries, projectProfitability, receivablesReport, resolvePeriod } from "@/modules/reports/report.service";

const url = process.env.TEST_DATABASE_URL;
const sfx = Math.random().toString(36).slice(2, 7);
const d = (s: string) => new Date(s + "T00:00:00Z");

describe.skipIf(!url)("reports tie out", () => {
  const db = new PrismaClient({ datasourceUrl: url });
  let founder = { userId: "", role: "FOUNDER" as const, companyId: "" };
  let fm = { userId: "", role: "FINANCE_MANAGER" as const, companyId: "" };
  let pA = "", pB = "", bank = "", cash = "";
  const nov = { from: d("2026-11-01"), to: d("2026-11-30") };

  beforeAll(async () => {
    const company = await db.company.create({ data: { name: "R " + sfx, legalName: "Crawlers", gstin: "29AAACC1234F1Z5", stateCode: "29", settings: { create: {} } } });
    const mk = async (n: string, role: "FOUNDER" | "FINANCE_MANAGER") => {
      const u = await db.user.create({ data: { name: n, email: `${n}-${sfx}@x.in` } });
      await db.companyUser.create({ data: { companyId: company.id, userId: u.id, role } });
      return { userId: u.id, role, companyId: company.id };
    };
    founder = (await mk("f", "FOUNDER")) as typeof founder;
    fm = (await mk("m", "FINANCE_MANAGER")) as typeof fm;
    const client = (await createClient(fm, { clientName: "Acme", clientType: "BUSINESS", gstTreatment: "UNREGISTERED", country: "IN", stateCode: "29" }, db)).id;
    const mkP = async (code: string, value: string, est = "") => {
      const p = await createProject(fm, { clientId: client, projectCode: code + sfx, projectName: "Project " + code, projectType: "SOFTWARE_DEVELOPMENT", billingType: "MILESTONE", contractValue: value, startDate: "2026-10-01", estimatedDevCost: est, milestones: [{ milestoneName: "Build", amount: value, isFinal: true }] }, db);
      await activateProject(founder, p.id, db);
      return p.id;
    };
    pA = await mkP("A", "300000", "100000");
    pB = await mkP("B", "100000");
    bank = (await saveAccount(founder, { accountName: "Bank", accountType: "CURRENT", openingBalance: "100000", openingDate: "2026-04-01" }, undefined, db)).id;
    cash = (await saveAccount(founder, { accountName: "Cash", accountType: "CASH", openingBalance: "0", openingDate: "2026-04-01" }, undefined, db)).id;
    await ensureExpenseCategories(company.id, db);
    const hosting = (await db.expenseCategory.findFirstOrThrow({ where: { companyId: company.id, name: "Hosting and Infrastructure" } })).id;
    const office = (await db.expenseCategory.findFirstOrThrow({ where: { companyId: company.id, name: "Office Expenses" } })).id;

    // October: invoice A (3L, no GST since 0%), paid in November
    const inv = await saveDraftInvoice(fm, { documentType: "TAX_INVOICE", clientId: client, projectId: pA, invoiceDate: "2026-10-20", dueDate: "2026-12-31", lines: [{ description: "Build", quantity: "1", unitPrice: "300000", gstRate: "0" }] }, undefined, db);
    await submitInvoice(fm, inv.id, db);
    await approveAndIssueInvoice(founder, inv.id, db, d("2026-10-20"));
    await recordPayment(fm, { clientId: client, paymentDate: "2026-11-05", amountReceived: "270000", tdsAmount: "30000", paymentMethod: "BANK_TRANSFER", transactionRef: "R1" + sfx, financialAccountId: bank, allocations: [{ invoiceId: inv.id, amount: "300000" }] }, db);
    // November: A delivered (3L earned), B delivered (1L earned)
    for (const [p, on] of [[pA, "2026-11-10"], [pB, "2026-11-20"]] as const) {
      const m = await db.projectMilestone.findFirstOrThrow({ where: { projectId: p } });
      await markMilestoneComplete(fm, m.id, db);
      await confirmMilestone(founder, m.id, d(on), db);
    }
    // November expenses: 40k direct to A, 10k direct to B, 20k overhead
    const exp = async (cat: string, amount: string, extra: Record<string, unknown>) => {
      const e = await saveDraftExpense(fm, { expenseDate: "2026-11-12", categoryId: cat, description: "Cost " + amount, amount, ...extra }, undefined, db);
      await submitExpense(fm, e.id, db);
      await decideExpense(founder, e.id, true, "", db);
      return e.id;
    };
    const e1 = await exp(hosting, "40000", { costTo: "PROJECT", projectId: pA });
    await exp(hosting, "10000", { costTo: "PROJECT", projectId: pB });
    await exp(office, "20000", { costTo: "OVERHEAD" });
    await markExpensePaid(fm, e1, { paidOn: "2026-11-15", financialAccountId: bank, paymentMethod: "BANK_TRANSFER" }, db);
    await transferBetweenAccounts(fm, { fromAccountId: bank, toAccountId: cash, transactionDate: "2026-11-16", amount: "10000" }, db);
    await recordTransaction(founder, { transactionType: "FOUNDER_WITHDRAWAL", financialAccountId: bank, transactionDate: "2026-11-25", amount: "50000", description: "Drawings" }, db);
  });
  afterAll(() => db.$disconnect());

  it("monthly series", async () => {
    const s = await monthlySeries(fm, { from: d("2026-10-01"), to: d("2026-11-30") }, db);
    expect(s.map((m) => m.label)).toEqual(["Oct 26", "Nov 26"]);
    expect([s[0].invoiced, s[0].earned, s[0].outstanding].map((x) => x.toNumber())).toEqual([300000, 0, 300000]);
    expect([s[1].earned, s[1].received, s[1].outstanding, s[1].expenses].map((x) => x.toNumber())).toEqual([400000, 270000, 0, 70000]);
    // cash in 2,70,000; cash out 40,000 expense + 50,000 withdrawal (transfer excluded)
    expect([s[1].cashIn, s[1].cashOut].map((x) => x.toNumber())).toEqual([270000, 90000]);
  });

  it("project profitability shares overhead by earned revenue", async () => {
    const r = await projectProfitability(fm, nov, db);
    const a = r.rows.find((x) => x.id === pA)!;
    const b = r.rows.find((x) => x.id === pB)!;
    // overhead 20,000 split 3:1 → 15,000 / 5,000
    expect([a.earned, a.directCosts, a.allocatedOverhead, a.netProfit].map((x) => x.toNumber())).toEqual([300000, 40000, 15000, 245000]);
    expect([b.allocatedOverhead, b.netProfit, b.margin?.toNumber()].map((x) => (typeof x === "number" ? x : x!.toNumber()))).toEqual([5000, 85000, 85]);
    expect(r.totals.netProfit.toNumber()).toBe(330000);
  });

  it("KPIs", async () => {
    const k = await dashboardKpis(fm, nov, db);
    expect(k.contractValue.toNumber()).toBe(400000);
    expect(k.revenueEarned.toNumber()).toBe(400000);
    expect(k.moneyReceived.toNumber()).toBe(270000);
    expect(k.pendingPayments.toNumber()).toBe(0);
    expect(k.totalExpenses.toNumber()).toBe(70000);
    expect(k.netCashMovement.toNumber()).toBe(180000);
    expect(k.estimatedProjectProfit?.toNumber()).toBe(200000); // only A has an estimate
    expect(k.actualProjectProfit.toNumber()).toBe(350000); // earned − direct costs
  });

  it("cash flow: opening + movement (+ transfers, net 0) = closing; withdrawals hidden from accountant", async () => {
    const c = await cashFlowReport(fm, nov, db);
    expect(c.openingBalance.toNumber()).toBe(100000);
    expect(c.netCashMovement.toNumber()).toBe(180000);
    expect(c.transfersImbalance.toNumber()).toBe(0);
    expect(c.closingBalance.toNumber()).toBe(280000);
    expect(c.openingBalance.plus(c.netCashMovement).plus(c.transfersImbalance).equals(c.closingBalance)).toBe(true);
    const acc = { userId: fm.userId, role: "ACCOUNTANT" as const, companyId: fm.companyId };
    expect((await cashFlowReport(acc, nov, db)).lines.some((l) => l.label === "Founder withdrawals")).toBe(false);
  });

  it("monthly report & expense breakdown & receivables", async () => {
    const m = await monthlyReport(fm, d("2026-11-01"), db);
    expect([m.openingCash, m.revenueEarned, m.paymentsReceived, m.expensesIncurred, m.expensesPaid, m.netProfit, m.closingCash].map((x) => x.toNumber()))
      .toEqual([100000, 400000, 270000, 70000, 40000, 330000, 280000]);
    const e = await expenseBreakdown(fm, nov, db);
    expect(e.rows.map((r) => [r.category, r.amount.toNumber()])).toEqual([["Hosting and Infrastructure", 50000], ["Office Expenses", 20000]]);
    expect([e.overhead.toNumber(), e.projectCosts.toNumber()]).toEqual([20000, 50000]);
    expect((await receivablesReport(fm, d("2026-11-30"), db)).total.toNumber()).toBe(0);
  });

  it("periods", () => {
    const now = new Date("2026-11-26T12:00:00Z");
    expect(resolvePeriod("this_fy", undefined, undefined, 4, now).range.from.toISOString().slice(0, 10)).toBe("2026-04-01");
    expect(resolvePeriod("prev_month", undefined, undefined, 4, now).range.to.toISOString().slice(0, 10)).toBe("2026-10-31");
    expect(resolvePeriod("prev_fy", undefined, undefined, 4, now).label).toBe("FY 2025-26");
    expect(resolvePeriod("custom", "2026-11-30", "2026-11-01", 4, now).key).toBe("this_fy"); // invalid → default
  });

  it("report tables export to CSV, Excel and PDF with the same totals", async () => {
    const t = await buildReport(fm, "profitability", nov, "November 2026", db);
    expect(t.totals?.[5]).toBe("330000.00");
    const csv = toCsv(t);
    expect(csv).toContain("330000.00");
    const xlsx = await toXlsx(t);
    expect(xlsx.subarray(0, 2).toString()).toBe("PK");
    const pdf = await toPdf(t, "Crawlers");
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    // formula injection is neutralised
    expect(toCsv({ title: "x", subtitle: "", columns: [{ label: "a" }], rows: [["=HYPERLINK(1)"], ["-500.00"]] })).toContain("'=HYPERLINK(1)");
    const acc = { userId: fm.userId, role: "ACCOUNTANT" as const, companyId: fm.companyId };
    await expect(buildReport(acc, "profitability", nov, "", db)).rejects.toThrow();
  });

  it("month-end close: founder only, past months only, locks entries, reopen needs a reason", async () => {
    const now = new Date("2026-12-05T00:00:00Z");
    await expect(closePeriod(fm, "2026-11", now, db)).rejects.toThrow();
    await expect(closePeriod(founder, "2026-12", now, db)).rejects.toThrow(/after it has ended/);
    await closePeriod(founder, "2026-11", now, db);
    const bank = (await db.financialAccount.findFirstOrThrow({ where: { companyId: fm.companyId, accountName: "Bank" } })).id;
    await expect(recordTransaction(founder, { transactionType: "OTHER_INCOME", financialAccountId: bank, transactionDate: "2026-11-28", amount: "10", description: "late" }, db)).rejects.toThrow(/closed/);
    await expect(reopenPeriod(founder, "2026-11", "", now, db)).rejects.toThrow(/reason/);
    await reopenPeriod(founder, "2026-11", "missed bank charge", now, db);
    expect(await db.auditLog.count({ where: { companyId: fm.companyId, action: { in: ["period.close", "period.reopen"] } } })).toBe(2);
  });
});
