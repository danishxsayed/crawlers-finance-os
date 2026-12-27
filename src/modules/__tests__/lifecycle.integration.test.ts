/**
 * One real month for one project, through every module, checking the books
 * tie out at each step:
 *
 *   Client Danish · Website project · our price ₹1,00,000 + 30% agent (Farhan)
 *   = client price ₹1,30,000 · Advance 30% / Design 30% / Final 40% · GST 18%
 *
 *   2 Nov  advance invoice ₹46,020 (39,000 + GST)
 *   5 Nov  client pays ₹45,240 + ₹780 TDS → advance paid, earned (non-refundable)
 *   6 Nov  founder pays Farhan his ₹9,000 (30% of 30,000)
 *  10 Nov  office expense ₹5,900, approved and paid
 *  15 Nov  design milestone done → confirmed → ₹39,000 earned → invoiced
 *  20 Nov  client pays ₹20,000 on the design invoice
 *  30 Nov  month-end: reports, dashboard, receivables, cash all agree
 *   Dec    November closed → back-dated entries refused → reopened with reason
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { d, makeCompany, n, TEST_URL } from "@/test/fixtures";
import { activateProject, createProject, getProjectSummary } from "@/modules/projects/project.service";
import { confirmMilestone, markMilestoneComplete } from "@/modules/projects/milestone.service";
import { approveAndIssueInvoice, saveDraftInvoice, submitInvoice } from "@/modules/invoices/invoice.service";
import { recordPayment } from "@/modules/payments/payment.service";
import { agentSummaries, commissionStatus, parseCommissionInput, requestPayout, saveAgent, setProjectCommission } from "@/modules/commissions/commission.service";
import { decideExpense, ensureExpenseCategories, markExpensePaid, saveDraftExpense, submitExpense } from "@/modules/expenses/expense.service";
import { accountBalances, recordTransaction } from "@/modules/transactions/transaction.service";
import { cashFlowReport, dashboardKpis, monthlyReport, projectProfitability, receivablesReport } from "@/modules/reports/report.service";
import { closeChecklist, closePeriod, reopenPeriod } from "@/modules/periods/periods";
import { invoicePdf, receiptPdf } from "@/modules/invoices/invoice.pdf";

describe.skipIf(!TEST_URL)("a month in the life of one project", () => {
  const db = new PrismaClient({ datasourceUrl: TEST_URL });
  let t: Awaited<ReturnType<typeof makeCompany>>;
  let projectId = "";
  let ms: { id: string; milestoneName: string; amount: { toString(): string } }[] = [];
  let advanceInv = "";
  let designInv = "";
  let advancePayment = "";
  const NOV = { from: d("2026-11-01"), to: d("2026-11-30") };
  const bank = async (on = "2026-11-30") => n((await accountBalances(t.company.id, d(on), db)).find((a) => a.id === t.bank.id)!.balance);
  const issue = async (amount: string, milestoneId: string, type: string, date: string) => {
    const inv = await saveDraftInvoice(t.fm, {
      documentType: type, clientId: t.client.id, projectId, invoiceDate: date, dueDate: "2027-01-15",
      lines: [{ description: "Milestone", quantity: "1", unitPrice: amount, gstRate: "18", milestoneId }],
    }, undefined, db);
    await submitInvoice(t.fm, inv.id, db);
    await approveAndIssueInvoice(t.founder, inv.id, db, d(date));
    return db.invoice.findUniqueOrThrow({ where: { id: inv.id } });
  };

  beforeAll(async () => {
    t = await makeCompany(db, "Life");
    await ensureExpenseCategories(t.company.id, db);
  });
  afterAll(() => db.$disconnect());

  it("1 · project with an agent: client price = our price + 30%", async () => {
    const agent = await saveAgent(t.fm, { name: "Farhan" }, undefined, db);
    const p = await createProject(t.fm, {
      clientId: t.client.id, projectCode: `WEB${t.sfx}`, projectName: "Danish Website", projectType: "WEBSITE_DEVELOPMENT", billingType: "MILESTONE",
      contractValue: "130000", startDate: "2026-11-01",
      milestones: [
        { milestoneName: "Advance", unit: "PERCENT", percentage: "30", isBillingOnly: true },
        { milestoneName: "Design", unit: "PERCENT", percentage: "30" },
        { milestoneName: "Final delivery", unit: "PERCENT", percentage: "40", isFinal: true },
      ],
    }, db);
    projectId = p.id;
    await setProjectCommission(t.fm, projectId, parseCommissionInput({ commissionEnabled: "1", agentId: agent.id, commissionMode: "PERCENT", commissionValue: "30" }), db);
    await activateProject(t.founder, projectId, db);
    ms = await db.projectMilestone.findMany({ where: { projectId }, orderBy: { sequence: "asc" } });
    expect(ms.map((m) => [m.milestoneName, n(m.amount)])).toEqual([["Advance", 39000], ["Design", 39000], ["Final delivery", 52000]]);
    const st = (await commissionStatus(t.fm, projectId, db))!;
    expect([n(st.commission), n(st.ourPrice), n(st.available)]).toEqual([30000, 100000, 0]);
  });

  it("2 · advance invoice: GST split CGST/SGST, nothing earned yet", async () => {
    const inv = await issue("39000", ms[0].id, "ADVANCE_INVOICE", "2026-11-02");
    advanceInv = inv.id;
    expect([n(inv.cgstAmount), n(inv.sgstAmount), n(inv.totalAmount)]).toEqual([3510, 3510, 46020]);
    expect(inv.invoiceNumber).toMatch(/2026-27/);
    expect(n((await getProjectSummary(t.fm, projectId, db)).earned)).toBe(0);
  });

  it("3 · client pays with TDS → advance paid in full and earned (non-refundable)", async () => {
    const p = await recordPayment(t.fm, {
      clientId: t.client.id, paymentDate: "2026-11-05", amountReceived: "45,240", tdsAmount: "780", paymentMethod: "BANK_TRANSFER",
      transactionRef: "UTR" + t.sfx, financialAccountId: t.bank.id, allocations: [{ invoiceId: advanceInv, amount: "46,020" }],
    }, db);
    advancePayment = p.id;
    const inv = await db.invoice.findUniqueOrThrow({ where: { id: advanceInv } });
    expect([inv.status, n(inv.balanceDue)]).toEqual(["PAID", 0]);
    expect(n((await getProjectSummary(t.fm, projectId, db)).earned)).toBe(39000);
    expect(await bank()).toBe(100000 + 45240); // TDS never reaches the bank
    expect((await receiptPdf(t.fm, p.id, db))!.buffer.subarray(0, 4).toString()).toBe("%PDF");
  });

  it("4 · agent becomes due in step with the client (30% paid → ₹9,000) and is paid as a project cost", async () => {
    const st = (await commissionStatus(t.fm, projectId, db))!;
    expect([n(st.paidPercent), n(st.available)]).toEqual([30, 9000]);
    await expect(requestPayout(t.founder, projectId, { amount: "9001", payoutDate: "2026-11-06", financialAccountId: t.bank.id }, db)).rejects.toThrow(/At most/);
    const r = await requestPayout(t.founder, projectId, { amount: "9,000", payoutDate: "2026-11-06", financialAccountId: t.bank.id }, db);
    expect(r.paid).toBe(true);
    expect(n((await commissionStatus(t.fm, projectId, db))!.available)).toBe(0);
    expect(await bank()).toBe(145240 - 9000);
    expect(n((await getProjectSummary(t.fm, projectId, db)).costs)).toBe(9000);
  });

  it("5 · office overhead expense: approved, paid, not charged to the project", async () => {
    const cat = await db.expenseCategory.findFirstOrThrow({ where: { companyId: t.company.id, name: "Office Expenses" } });
    const ex = await saveDraftExpense(t.acc, { expenseDate: "2026-11-10", categoryId: cat.id, description: "Printer ink", amount: "5000", taxAmount: "900", costTo: "OVERHEAD" }, undefined, db);
    await submitExpense(t.acc, ex.id, db);
    await decideExpense(t.fm, ex.id, true, "", db); // under ₹10,000: a finance manager approves
    await markExpensePaid(t.fm, ex.id, { paidOn: "2026-11-10", financialAccountId: t.bank.id, paymentMethod: "UPI" }, db);
    expect(await bank()).toBe(136240 - 5900);
    expect(n((await getProjectSummary(t.fm, projectId, db)).costs)).toBe(9000);
  });

  it("6 · design done → confirmed → earned → invoiced → part-paid", async () => {
    await markMilestoneComplete(t.fm, ms[1].id, db);
    await confirmMilestone(t.founder, ms[1].id, d("2026-11-15"), db);
    expect(n((await getProjectSummary(t.fm, projectId, db)).earned)).toBe(78000);
    const inv = await issue("39000", ms[1].id, "TAX_INVOICE", "2026-11-16");
    designInv = inv.id;
    await recordPayment(t.fm, {
      clientId: t.client.id, paymentDate: "2026-11-20", amountReceived: "20000", tdsAmount: "0", paymentMethod: "UPI",
      transactionRef: "UPI" + t.sfx, financialAccountId: t.bank.id, allocations: [{ invoiceId: designInv, amount: "20000" }],
    }, db);
    expect((await db.invoice.findUniqueOrThrow({ where: { id: designInv } })).status).toBe("PARTIALLY_PAID");
    // more of the agent is now due, never more than client-paid share of 30,000
    const st = (await commissionStatus(t.fm, projectId, db))!;
    expect(n(st.available)).toBeGreaterThan(0);
    expect(n(st.due)).toBeLessThanOrEqual(30000 * n(st.paidPercent) / 100 + 0.01);
  });

  it("7 · month-end: every report tells the same story", async () => {
    const m = await monthlyReport(t.founder, d("2026-11-01"), db);
    expect(n(m.revenueEarned)).toBe(78000);
    expect(n(m.paymentsReceived)).toBe(45240 + 20000);
    expect(n(m.expensesIncurred)).toBe(9000 + 5000); // cost is before GST (input credit)
    expect(n(m.expensesPaid)).toBe(9000 + 5900); // cash out includes the GST
    expect(n(m.closingCash) - n(m.openingCash)).toBe(n(m.netCashMovement));
    expect(n(m.closingCash)).toBe(150340 + n((await accountBalances(t.company.id, d("2026-11-30"), db)).find((a) => a.id === t.cash.id)!.balance));

    const cash = await cashFlowReport(t.founder, NOV, db);
    expect(n(cash.netCashMovement)).toBe(45240 + 20000 - 9000 - 5900);

    const ar = await receivablesReport(t.founder, d("2026-11-30"), db);
    const ours = ar.lines.filter((l) => l.project === "Danish Website");
    expect(ours.map((l) => [l.invoiceNumber, n(l.outstanding)])).toEqual([[(await db.invoice.findUniqueOrThrow({ where: { id: designInv } })).invoiceNumber, 26020]]);

    const prof = await projectProfitability(t.founder, NOV, db);
    const row = prof.rows.find((r) => r.projectName === "Danish Website")!;
    expect([n(row.earned), n(row.directCosts), n(row.grossProfit)]).toEqual([78000, 9000, 69000]);
    expect(n(row.netProfit)).toBe(69000 - n(row.allocatedOverhead)); // office overhead shared by earnings
    expect(n(row.allocatedOverhead)).toBeGreaterThan(0);
    expect(n(row.allocatedOverhead)).toBeLessThanOrEqual(5000);

    const k = await dashboardKpis(t.founder, NOV, db);
    expect([n(k.revenueEarned), n(k.moneyReceived)]).toEqual([78000, 65240]);
    expect(n(k.pendingPayments)).toBeGreaterThanOrEqual(26020);

    const agent = (await agentSummaries(t.fm, db)).find((a) => a.name === "Farhan")!;
    expect([n(agent.totals.commission), n(agent.totals.paid)]).toEqual([30000, 9000]);

    expect((await invoicePdf(t.fm, designInv, db))!.buffer.subarray(0, 4).toString()).toBe("%PDF");
  });

  it("8 · close November; back-dated changes refused until reopened with a reason", async () => {
    const dec = new Date("2026-12-27T10:00:00Z");
    expect((await closeChecklist(t.company.id, d("2026-11-01"), db)).filter((c) => c.blocking && c.count > 0)).toEqual([]);
    await expect(closePeriod(t.fm, "2026-11", dec, db)).rejects.toThrow(); // founder only
    await expect(closePeriod(t.founder, "2026-12", dec, db)).rejects.toThrow(/after it has ended/);
    await closePeriod(t.founder, "2026-11", dec, db);

    const late = { clientId: t.client.id, paymentDate: "2026-11-28", amountReceived: "26020", tdsAmount: "0", paymentMethod: "UPI", transactionRef: "LATE" + t.sfx, financialAccountId: t.bank.id, allocations: [{ invoiceId: designInv, amount: "26020" }] };
    await expect(recordPayment(t.fm, late, db)).rejects.toThrow(/closed/i);
    await expect(recordTransaction(t.fm, { transactionType: "OTHER_EXPENSE", financialAccountId: t.bank.id, transactionDate: "2026-11-29", amount: "50", description: "Bank charges" }, db)).rejects.toThrow(/closed/i);
    await expect(markMilestoneComplete(t.fm, ms[2].id, db).then(() => confirmMilestone(t.founder, ms[2].id, d("2026-11-30"), db))).rejects.toThrow(/closed/i);
    // even a draft can't be dated in a closed month
    const cat = await db.expenseCategory.findFirstOrThrow({ where: { companyId: t.company.id, name: "Office Expenses" } });
    await expect(saveDraftExpense(t.acc, { expenseDate: "2026-11-25", categoryId: cat.id, description: "Late bill", amount: "500", costTo: "OVERHEAD" }, undefined, db)).rejects.toThrow(/2026-11 is closed/);
    await expect(saveDraftInvoice(t.fm, { documentType: "TAX_INVOICE", clientId: t.client.id, invoiceDate: "2026-11-25", dueDate: "2027-01-15", lines: [{ description: "Late work", quantity: "1", unitPrice: "100", gstRate: "18" }] }, undefined, db)).rejects.toThrow(/2026-11 is closed/);
    // December is still open
    await recordPayment(t.fm, { ...late, paymentDate: "2026-12-02", transactionRef: "DEC" + t.sfx }, db);
    expect((await db.invoice.findUniqueOrThrow({ where: { id: designInv } })).status).toBe("PAID");
    // November's numbers didn't move
    expect(n((await monthlyReport(t.founder, d("2026-11-01"), db)).paymentsReceived)).toBe(65240);

    await expect(reopenPeriod(t.founder, "2026-11", " ", dec, db)).rejects.toThrow(/reason/);
    await reopenPeriod(t.founder, "2026-11", "CA found a missing bank charge", dec, db);
    await recordTransaction(t.fm, { transactionType: "OTHER_EXPENSE", financialAccountId: t.bank.id, transactionDate: "2026-11-29", amount: "50", description: "Bank charges" }, db);
    expect(await bank()).toBe(150340 - 50); // 30 Nov balance; the 2 Dec payment comes after
  });

  it("9 · everything that changed money left an audit trail", async () => {
    const actions = new Set((await db.auditLog.findMany({ where: { companyId: t.company.id }, select: { action: true } })).map((a) => a.action));
    for (const a of ["project.create", "project.approve", "invoice.submit", "invoice.approve", "invoice.issue", "payment.create", "revenue.post",
      "expense.create", "expense.pay", "approval.selfApproved", "milestone.complete", "milestone.confirm", "transaction.post", "period.close", "period.reopen", "agent.create"]) {
      expect(actions, a).toContain(a);
    }
  });
});
