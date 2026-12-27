/**
 * Phase 4 against PostgreSQL: expense approval thresholds, cost splits feeding
 * project profit, paying expenses, restricted salaries, accounts & balances,
 * transfers, withdrawals, refunds of client credit, reversals.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { createClient } from "@/modules/clients/client.service";
import { activateProject, createProject, getProjectSummary } from "@/modules/projects/project.service";
import { decideExpense, ensureExpenseCategories, getExpense, listExpenses, markExpensePaid, saveDraftExpense, submitExpense } from "@/modules/expenses/expense.service";
import { accountBalances, listTransactions, recordTransaction, reverseTransaction, saveAccount, transferBetweenAccounts } from "@/modules/transactions/transaction.service";
import { recordPayment } from "@/modules/payments/payment.service";

const url = process.env.TEST_DATABASE_URL;
const sfx = Math.random().toString(36).slice(2, 7);

describe.skipIf(!url)("expenses & transactions", () => {
  const db = new PrismaClient({ datasourceUrl: url });
  let founder = { userId: "", role: "FOUNDER" as const, companyId: "" };
  let fm = { userId: "", role: "FINANCE_MANAGER" as const, companyId: "" };
  let acc = { userId: "", role: "ACCOUNTANT" as const, companyId: "" };
  let p1 = "", p2 = "", bank = "", cash = "", hosting = "", salaries = "", clientId = "";

  beforeAll(async () => {
    const company = await db.company.create({ data: { name: "C " + sfx, legalName: "Crawlers", settings: { create: { expenseApprovalThreshold: "10000" } } } });
    const mk = async (n: string, role: "FOUNDER" | "FINANCE_MANAGER" | "ACCOUNTANT") => {
      const u = await db.user.create({ data: { name: n, email: `${n}-${sfx}@x.in` } });
      await db.companyUser.create({ data: { companyId: company.id, userId: u.id, role } });
      return { userId: u.id, role, companyId: company.id };
    };
    founder = (await mk("f", "FOUNDER")) as typeof founder;
    fm = (await mk("m", "FINANCE_MANAGER")) as typeof fm;
    acc = (await mk("a", "ACCOUNTANT")) as typeof acc;
    clientId = (await createClient(fm, { clientName: "Acme", clientType: "BUSINESS", gstTreatment: "UNREGISTERED", country: "IN", stateCode: "29" }, db)).id;
    const mkP = async (code: string) => {
      const p = await createProject(fm, { clientId, projectCode: code + sfx, projectName: "Project " + code, projectType: "SOFTWARE_DEVELOPMENT", billingType: "MILESTONE", contractValue: "100000", startDate: "2026-04-01", milestones: [{ milestoneName: "All", amount: "100000", isFinal: true }] }, db);
      await activateProject(founder, p.id, db);
      return p.id;
    };
    p1 = await mkP("A");
    p2 = await mkP("B");
    await ensureExpenseCategories(company.id, db);
    hosting = (await db.expenseCategory.findFirstOrThrow({ where: { companyId: company.id, name: "Hosting and Infrastructure" } })).id;
    salaries = (await db.expenseCategory.findFirstOrThrow({ where: { companyId: company.id, name: "Salaries" } })).id;
    bank = (await saveAccount(founder, { accountName: "HDFC Current", accountType: "CURRENT", openingBalance: "500000", openingDate: "2026-04-01", notes: "HDFC ••1234" }, undefined, db)).id;
    cash = (await saveAccount(founder, { accountName: "Cash", accountType: "CASH", openingBalance: "0", openingDate: "2026-04-01" }, undefined, db)).id;
  });
  afterAll(() => db.$disconnect());

  it("accounts: founder-only, no full account numbers", async () => {
    await expect(saveAccount(fm, { accountName: "X", accountType: "CASH", openingBalance: "0", openingDate: "2026-04-01" }, undefined, db)).rejects.toThrow(/Permission/);
    await expect(saveAccount(founder, { accountName: "Yes Bank", accountType: "SAVINGS", openingBalance: "0", openingDate: "2026-04-01", notes: "A/c 50200012345678" }, undefined, db)).rejects.toThrow(/last 4/);
  });

  it("₹10,000 hosting split 50/30/20 → finance manager approves; costs reach projects", async () => {
    const e = await saveDraftExpense(acc, {
      expenseDate: "2026-11-05", categoryId: hosting, vendorName: "AWS", description: "November hosting", amount: "10000", taxAmount: "1800",
      costTo: "SPLIT", splitBy: "PERCENT", splits: [{ projectId: p1, value: "50" }, { projectId: p2, value: "30" }, { projectId: "", value: "20" }],
    }, undefined, db);
    const s = await submitExpense(acc, e.id, db);
    expect(s.number).toBe("CT/EXP/2026-27/0001");
    expect(s.requiredRole).toBe("FOUNDER"); // 11,800 incl. GST ≥ 10,000
    await expect(decideExpense(fm, e.id, true, "", db)).rejects.toThrow(/founder/);
    await decideExpense(founder, e.id, true, "", db);
    const a = await getProjectSummary(founder, p1, db);
    const b = await getProjectSummary(founder, p2, db);
    expect([a.costs.toNumber(), b.costs.toNumber()]).toEqual([5000, 3000]); // pre-GST cost only
    await markExpensePaid(acc, e.id, { paidOn: "2026-11-06", financialAccountId: bank, paymentMethod: "BANK_TRANSFER", reference: "N123" }, db);
    const t = await db.transaction.findFirstOrThrow({ where: { expenseId: e.id } });
    expect([t.direction, t.amount.toString()]).toEqual(["OUT", "11800"]); // bank pays incl. GST
    await expect(markExpensePaid(acc, e.id, { paidOn: "2026-11-06", financialAccountId: bank, paymentMethod: "UPI" }, db)).rejects.toThrow(/Already paid/);
  });

  it("small expense: finance manager approves, but not their own; rejection comes back editable", async () => {
    const mine = await saveDraftExpense(fm, { expenseDate: "2026-11-07", categoryId: hosting, description: "Domain renewal", amount: "1200", costTo: "PROJECT", projectId: p1 }, undefined, db);
    await submitExpense(fm, mine.id, db);
    await expect(decideExpense(fm, mine.id, true, "", db)).rejects.toThrow(/own|recorded/);
    await expect(decideExpense(acc, mine.id, true, "", db)).rejects.toThrow(/Permission/);
    const theirs = await saveDraftExpense(acc, { expenseDate: "2026-11-07", categoryId: hosting, description: "Figma seat", amount: "900", costTo: "OVERHEAD" }, undefined, db);
    await submitExpense(acc, theirs.id, db);
    await expect(decideExpense(fm, theirs.id, false, "", db)).rejects.toThrow(/why/);
    await decideExpense(fm, theirs.id, false, "Wrong category", db);
    expect((await db.expense.findUniqueOrThrow({ where: { id: theirs.id } })).approvalStatus).toBe("REJECTED");
    await saveDraftExpense(acc, { expenseDate: "2026-11-07", categoryId: hosting, description: "Figma seat (fixed)", amount: "900" }, theirs.id, db);
    await submitExpense(acc, theirs.id, db);
    await decideExpense(fm, theirs.id, true, "", db);
    expect((await db.expense.findUniqueOrThrow({ where: { id: theirs.id } })).expenseNumber).toBe("CT/EXP/2026-27/0003"); // keeps its number
  });

  it("salaries are hidden from accountants unless granted", async () => {
    await expect(saveDraftExpense(acc, { expenseDate: "2026-11-30", categoryId: salaries, description: "Nov salaries", amount: "300000" }, undefined, db)).rejects.toThrow(/can't record/);
    const sal = await saveDraftExpense(fm, { expenseDate: "2026-11-30", categoryId: salaries, description: "Nov salaries", amount: "300000" }, undefined, db);
    expect((await listExpenses(acc, {}, db)).rows.some((r) => r.id === sal.id)).toBe(false);
    expect(await getExpense(acc, sal.id, db)).toBeNull();
    expect((await listExpenses({ ...acc, canViewRestricted: true }, {}, db)).rows.some((r) => r.id === sal.id)).toBe(true);
  });

  it("transfers move money but are not income/expense; withdrawals restricted; reversal (founder)", async () => {
    await transferBetweenAccounts(fm, { fromAccountId: bank, toAccountId: cash, transactionDate: "2026-11-10", amount: "20000" }, db);
    await expect(transferBetweenAccounts(fm, { fromAccountId: bank, toAccountId: bank, transactionDate: "2026-11-10", amount: "1" }, db)).rejects.toThrow(/different/);
    await expect(recordTransaction(acc, { transactionType: "FOUNDER_WITHDRAWAL", financialAccountId: bank, transactionDate: "2026-11-11", amount: "50000", description: "Drawings" }, db)).rejects.toThrow(/withdrawals/);
    const w = await recordTransaction(founder, { transactionType: "FOUNDER_WITHDRAWAL", financialAccountId: bank, transactionDate: "2026-11-11", amount: "50000", description: "Drawings", counterparty: "Tahur" }, db);
    await recordTransaction(fm, { transactionType: "LOAN_RECEIVED", financialAccountId: bank, transactionDate: "2026-11-12", amount: "200000", description: "Working capital loan", counterparty: "HDFC" }, db);
    await expect(recordTransaction(acc, { transactionType: "OTHER_INCOME", financialAccountId: bank, transactionDate: "2026-03-01", amount: "1", description: "Before opening" }, db)).rejects.toThrow(/starts on/);
    let [b, c] = await accountBalances(founder.companyId, new Date("2026-12-01"), db);
    // 5,00,000 − 11,800 (hosting) − 20,000 (transfer) − 50,000 (withdrawal) + 2,00,000 (loan)
    expect([b.balance.toNumber(), c.balance.toNumber()]).toEqual([618200, 20000]);
    expect((await listTransactions(acc, {}, db)).rows.some((r) => r.id === w.id)).toBe(false); // hidden from accountant
    await expect(reverseTransaction(fm, w.id, "typo", db)).rejects.toThrow(/Permission/);
    await reverseTransaction(founder, w.id, "Entered twice", db, new Date("2026-11-20T10:00:00Z"));
    await expect(reverseTransaction(founder, w.id, "again", db)).rejects.toThrow(/Already reversed/);
    [b] = await accountBalances(founder.companyId, new Date("2026-12-01"), db);
    expect(b.balance.toNumber()).toBe(668200);
  });

  it("refunding a client's unapplied credit reduces that credit", async () => {
    const p = await recordPayment(acc, { clientId, paymentDate: "2026-11-15", amountReceived: "25000", paymentMethod: "UPI", transactionRef: "UPI-R-" + sfx, financialAccountId: bank }, db);
    expect(p.unallocatedAmount.toString()).toBe("25000");
    await expect(recordTransaction(fm, { transactionType: "REFUND", financialAccountId: bank, transactionDate: "2026-11-16", amount: "30000", description: "Refund", clientId, paymentId: p.id }, db)).rejects.toThrow(/unapplied/);
    const r = await recordTransaction(fm, { transactionType: "REFUND", financialAccountId: bank, transactionDate: "2026-11-16", amount: "5000", description: "Refund of excess", clientId, paymentId: p.id }, db);
    expect((await db.payment.findUniqueOrThrow({ where: { id: p.id } })).unallocatedAmount.toString()).toBe("20000");
    await reverseTransaction(founder, r.id, "Refund bounced", db, new Date("2026-11-20T10:00:00Z"));
    expect((await db.payment.findUniqueOrThrow({ where: { id: p.id } })).unallocatedAmount.toString()).toBe("25000");
  });
});
