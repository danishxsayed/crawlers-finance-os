/**
 * Reporting (PRD §4, §11, Phase 5). All figures in base currency (INR),
 * calculated from source records, scoped to one company.
 *
 * Definitions (see docs/HOW_WE_COUNT_MONEY.md):
 *   Earned      revenue_entries by earned_on date
 *   Invoiced    issued tax/advance/final invoices + debit notes − credit notes, by document date
 *   Received    cash that reached the bank (client payments, by payment date; TDS shown separately)
 *   Expenses    approved expenses, before GST, by expense date
 *   Cash in/out posted transactions excluding transfers between own accounts
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { assertCan, can, type Actor } from "@/lib/permissions";
import { D, Decimal, round2, sum } from "@/lib/financial/money";
import { revisedContractValue } from "@/lib/financial/revenue";
import { agingBucket, daysOverdue, type AgingBucket } from "@/lib/financial/allocation";
import { financialYearLabel } from "@/lib/financial/numbering";
import { accountBalances } from "@/modules/transactions/transaction.service";
import { refreshOverdue, RECEIVABLE_TYPES } from "@/modules/invoices/invoice.service";

type Ctx = Actor & { companyId: string };
export interface DateRange { from: Date; to: Date }

// ---------------------------------------------------------------------------
// Periods
// ---------------------------------------------------------------------------

export const PERIODS = [
  ["this_month", "This month"],
  ["prev_month", "Previous month"],
  ["this_fy", "This financial year"],
  ["prev_fy", "Previous financial year"],
  ["custom", "Custom"],
] as const;
export type PeriodKey = (typeof PERIODS)[number][0];

const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d));
export const istToday = (now = new Date()) => {
  const ist = new Date(now.getTime() + 5.5 * 3_600_000);
  return utc(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate());
};

export function resolvePeriod(key: string | undefined, from?: string, to?: string, fyStartMonth = 4, now = new Date()): { key: PeriodKey; range: DateRange; label: string } {
  const t = istToday(now);
  const y = t.getUTCFullYear();
  const m = t.getUTCMonth();
  const fyStartYear = m + 1 >= fyStartMonth ? y : y - 1;
  const fy = (sy: number) => ({ from: utc(sy, fyStartMonth - 1, 1), to: utc(sy + 1, fyStartMonth - 1, 0) });
  const valid = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + "T00:00:00Z") : null);
  switch (key) {
    case "this_month":
      return { key, range: { from: utc(y, m, 1), to: utc(y, m + 1, 0) }, label: t.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }) };
    case "prev_month": {
      const s = utc(y, m - 1, 1);
      return { key, range: { from: s, to: utc(y, m, 0) }, label: s.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }) };
    }
    case "prev_fy":
      return { key, range: fy(fyStartYear - 1), label: `FY ${financialYearLabel(fy(fyStartYear - 1).from, fyStartMonth)}` };
    case "custom": {
      const f = valid(from);
      const tt = valid(to);
      if (f && tt && f <= tt) return { key, range: { from: f, to: tt }, label: `${from} to ${to}` };
      break;
    }
  }
  return { key: "this_fy", range: fy(fyStartYear), label: `FY ${financialYearLabel(fy(fyStartYear).from, fyStartMonth)}` };
}

export function monthsIn(range: DateRange): Date[] {
  const out: Date[] = [];
  let c = utc(range.from.getUTCFullYear(), range.from.getUTCMonth(), 1);
  while (c <= range.to && out.length < 36) {
    out.push(c);
    c = utc(c.getUTCFullYear(), c.getUTCMonth() + 1, 1);
  }
  return out;
}
const monthKey = (d: Date) => d.toISOString().slice(0, 7);
export const monthLabel = (d: Date) => d.toLocaleDateString("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" });
const endOfMonth = (d: Date) => utc(d.getUTCFullYear(), d.getUTCMonth() + 1, 0);

/** Group rows into months by a date field and sum an amount field. */
function byMonth<T>(rows: T[], date: (r: T) => Date, amount: (r: T) => string | Decimal) {
  const m = new Map<string, Decimal>();
  for (const r of rows) {
    const k = monthKey(date(r));
    m.set(k, (m.get(k) ?? D(0)).plus(amount(r)));
  }
  return m;
}

// ---------------------------------------------------------------------------
// Monthly series (dashboard charts, revenue report)
// ---------------------------------------------------------------------------

export async function monthlySeries(ctx: Ctx, range: DateRange, db: PrismaClient = prisma) {
  const c = ctx.companyId;
  const within = { gte: range.from, lte: range.to };
  const [revenue, invoices, credits, payments, expenses, txs, allInvoices, allCredits, allAllocations] = await Promise.all([
    db.revenueEntry.findMany({ where: { companyId: c, earnedOn: within }, select: { earnedOn: true, amountBase: true } }),
    db.invoice.findMany({ where: { companyId: c, documentType: { in: RECEIVABLE_TYPES }, invoiceNumber: { not: null }, status: { not: "CANCELLED" }, invoiceDate: within }, select: { invoiceDate: true, totalAmountBase: true } }),
    db.invoice.findMany({ where: { companyId: c, documentType: "CREDIT_NOTE", status: "ISSUED", invoiceDate: within }, select: { invoiceDate: true, totalAmountBase: true } }),
    db.payment.findMany({ where: { companyId: c, status: "POSTED", paymentDate: within }, select: { paymentDate: true, amountReceivedBase: true, tdsAmount: true } }),
    db.expense.findMany({ where: { companyId: c, approvalStatus: "APPROVED", expenseDate: within }, select: { expenseDate: true, amountBase: true } }),
    db.transaction.findMany({ where: { companyId: c, status: "POSTED", transactionType: { not: "BANK_TRANSFER" }, transactionDate: within }, select: { transactionDate: true, direction: true, amountBase: true } }),
    // for month-end outstanding:
    db.invoice.findMany({ where: { companyId: c, documentType: { in: RECEIVABLE_TYPES }, invoiceNumber: { not: null }, status: { not: "CANCELLED" }, invoiceDate: { lte: range.to } }, select: { invoiceDate: true, totalAmountBase: true } }),
    db.invoice.findMany({ where: { companyId: c, documentType: "CREDIT_NOTE", status: "ISSUED", invoiceDate: { lte: range.to } }, select: { invoiceDate: true, totalAmountBase: true } }),
    db.paymentAllocation.findMany({ where: { companyId: c, payment: { status: "POSTED", paymentDate: { lte: range.to } }, invoice: { status: { not: "CANCELLED" } } }, select: { allocatedAmount: true, payment: { select: { paymentDate: true } } } }),
  ]);
  const rev = byMonth(revenue, (r) => r.earnedOn, (r) => r.amountBase.toString());
  const inv = byMonth(invoices, (r) => r.invoiceDate, (r) => r.totalAmountBase.toString());
  const cn = byMonth(credits, (r) => r.invoiceDate, (r) => r.totalAmountBase.toString());
  const rec = byMonth(payments, (r) => r.paymentDate, (r) => r.amountReceivedBase.toString());
  const exp = byMonth(expenses, (r) => r.expenseDate, (r) => r.amountBase.toString());
  const cin = byMonth(txs.filter((t) => t.direction === "IN"), (r) => r.transactionDate, (r) => r.amountBase.toString());
  const cout = byMonth(txs.filter((t) => t.direction === "OUT"), (r) => r.transactionDate, (r) => r.amountBase.toString());

  return monthsIn(range).map((m) => {
    const k = monthKey(m);
    const end = endOfMonth(m);
    const outstanding = sum(allInvoices.filter((i) => i.invoiceDate <= end).map((i) => i.totalAmountBase.toString()))
      .minus(sum(allCredits.filter((i) => i.invoiceDate <= end).map((i) => i.totalAmountBase.toString())))
      .minus(sum(allAllocations.filter((a) => a.payment.paymentDate <= end).map((a) => a.allocatedAmount.toString())));
    return {
      month: k,
      label: monthLabel(m),
      earned: round2(rev.get(k) ?? D(0)),
      invoiced: round2((inv.get(k) ?? D(0)).minus(cn.get(k) ?? D(0))),
      received: round2(rec.get(k) ?? D(0)),
      outstanding: round2(Decimal.max(outstanding, 0)),
      expenses: round2(exp.get(k) ?? D(0)),
      cashIn: round2(cin.get(k) ?? D(0)),
      cashOut: round2(cout.get(k) ?? D(0)),
    };
  });
}

// ---------------------------------------------------------------------------
// Expenses by category
// ---------------------------------------------------------------------------

export async function expenseBreakdown(ctx: Ctx, range: DateRange, db: PrismaClient = prisma) {
  const restricted = can(ctx, "restricted.view");
  const rows = await db.expense.groupBy({
    by: ["categoryId"],
    where: { companyId: ctx.companyId, approvalStatus: "APPROVED", expenseDate: { gte: range.from, lte: range.to } },
    _sum: { amountBase: true, taxAmount: true },
    _count: true,
  });
  const cats = await db.expenseCategory.findMany({ where: { companyId: ctx.companyId } });
  const out = rows.map((r) => {
    const cat = cats.find((c) => c.id === r.categoryId);
    const hidden = cat?.isRestricted && !restricted;
    return { category: hidden ? "Restricted (salaries etc.)" : cat?.name ?? "—", amount: round2(D(r._sum.amountBase?.toString())), gst: round2(D(r._sum.taxAmount?.toString())), count: r._count };
  });
  // merge hidden ones into a single row
  const merged = new Map<string, (typeof out)[number]>();
  for (const r of out) {
    const m = merged.get(r.category);
    merged.set(r.category, m ? { ...m, amount: m.amount.plus(r.amount), gst: m.gst.plus(r.gst), count: m.count + r.count } : r);
  }
  const list = [...merged.values()].sort((a, b) => b.amount.comparedTo(a.amount));
  const total = sum(list.map((r) => r.amount));
  const overhead = await db.expenseAllocation.aggregate({
    where: { companyId: ctx.companyId, projectId: null, expense: { approvalStatus: "APPROVED", expenseDate: { gte: range.from, lte: range.to } } },
    _sum: { allocationAmount: true },
  });
  return { rows: list, total, overhead: round2(D(overhead._sum.allocationAmount?.toString())), projectCosts: total.minus(D(overhead._sum.allocationAmount?.toString())) };
}

// ---------------------------------------------------------------------------
// Project profitability (PRD §11.4)
// ---------------------------------------------------------------------------

/**
 * Earned revenue and costs per project in the period. Company overhead for the
 * period is shared out in proportion to each project's earned revenue.
 * Lifetime figures (contract value, estimates) are shown alongside.
 */
export async function projectProfitability(ctx: Ctx, range: DateRange, db: PrismaClient = prisma) {
  const c = ctx.companyId;
  const [projects, revenue, direct, overheadAgg] = await Promise.all([
    db.project.findMany({
      where: { companyId: c, status: { in: ["ACTIVE", "ON_HOLD", "COMPLETED", "CANCELLED"] } },
      include: { client: { select: { clientName: true } }, variations: { select: { amount: true, status: true } } },
    }),
    db.revenueEntry.groupBy({ by: ["projectId"], where: { companyId: c, earnedOn: { gte: range.from, lte: range.to } }, _sum: { amountBase: true } }),
    db.expenseAllocation.groupBy({
      by: ["projectId"],
      where: { companyId: c, projectId: { not: null }, expense: { approvalStatus: "APPROVED", expenseDate: { gte: range.from, lte: range.to } } },
      _sum: { allocationAmount: true },
    }),
    db.expenseAllocation.aggregate({ where: { companyId: c, projectId: null, expense: { approvalStatus: "APPROVED", expenseDate: { gte: range.from, lte: range.to } } }, _sum: { allocationAmount: true } }),
  ]);
  const overhead = round2(D(overheadAgg._sum.allocationAmount?.toString()));
  const rows = projects.map((p) => {
    const earned = round2(D(revenue.find((r) => r.projectId === p.id)?._sum.amountBase?.toString()));
    const directCosts = round2(D(direct.find((r) => r.projectId === p.id)?._sum.allocationAmount?.toString()));
    const contract = revisedContractValue(p.contractValue.toString(), p.variations.map((v) => ({ amount: v.amount.toString(), status: v.status })));
    const estCost = sum([p.estimatedDevCost, p.estimatedContractorCost, p.estimatedOtherCost].map((x) => x?.toString() ?? "0"));
    return { id: p.id, projectName: p.projectName, projectCode: p.projectCode, clientName: p.client.clientName, status: p.status, contract, earned, directCosts, estimatedCost: estCost, estimatedProfit: estCost.isZero() ? null : contract.minus(estCost) };
  }).filter((r) => !r.earned.isZero() || !r.directCosts.isZero() || r.status === "ACTIVE");
  const totalEarned = sum(rows.map((r) => r.earned));
  const out = rows.map((r) => {
    const allocatedOverhead = totalEarned.isZero() ? D(0) : round2(overhead.times(r.earned).dividedBy(totalEarned));
    const grossProfit = r.earned.minus(r.directCosts);
    const netProfit = grossProfit.minus(allocatedOverhead);
    return { ...r, allocatedOverhead, grossProfit, netProfit, margin: r.earned.isZero() ? null : round2(netProfit.dividedBy(r.earned).times(100)) };
  }).sort((a, b) => b.earned.comparedTo(a.earned));
  // put any rounding paisa of overhead on the first row so totals tie out
  const allocated = sum(out.map((r) => r.allocatedOverhead));
  if (out.length && !totalEarned.isZero() && !allocated.equals(overhead)) {
    const diff = overhead.minus(allocated);
    out[0] = { ...out[0], allocatedOverhead: out[0].allocatedOverhead.plus(diff), netProfit: out[0].netProfit.minus(diff) };
  }
  return {
    rows: out,
    totals: {
      earned: totalEarned,
      directCosts: sum(out.map((r) => r.directCosts)),
      overhead,
      grossProfit: sum(out.map((r) => r.grossProfit)),
      netProfit: sum(out.map((r) => r.netProfit)),
      unallocatedOverhead: totalEarned.isZero() ? overhead : D(0),
    },
  };
}

// ---------------------------------------------------------------------------
// KPIs (PRD §4.1)
// ---------------------------------------------------------------------------

export async function dashboardKpis(ctx: Ctx, range: DateRange, db: PrismaClient = prisma) {
  const c = ctx.companyId;
  await refreshOverdue(c, new Date(), db);
  const [projects, earned, received, pending, expenses, txs, prof] = await Promise.all([
    db.project.findMany({ where: { companyId: c, archivedAt: null, status: { in: ["ACTIVE", "ON_HOLD", "COMPLETED"] } }, select: { contractValue: true, estimatedDevCost: true, estimatedContractorCost: true, estimatedOtherCost: true, variations: { select: { amount: true, status: true } } } }),
    db.revenueEntry.aggregate({ where: { companyId: c, earnedOn: { gte: range.from, lte: range.to } }, _sum: { amountBase: true } }),
    db.payment.aggregate({ where: { companyId: c, status: "POSTED", paymentDate: { gte: range.from, lte: range.to } }, _sum: { amountReceivedBase: true } }),
    db.invoice.aggregate({ where: { companyId: c, status: { in: ["ISSUED", "PARTIALLY_PAID", "OVERDUE"] }, documentType: { in: RECEIVABLE_TYPES } }, _sum: { balanceDue: true } }),
    db.expense.aggregate({ where: { companyId: c, approvalStatus: "APPROVED", expenseDate: { gte: range.from, lte: range.to } }, _sum: { amountBase: true } }),
    db.transaction.groupBy({ by: ["direction"], where: { companyId: c, status: "POSTED", transactionType: { not: "BANK_TRANSFER" }, transactionDate: { gte: range.from, lte: range.to } }, _sum: { amountBase: true } }),
    projectProfitability(ctx, range, db),
  ]);
  const contracts = projects.map((p) => ({
    revised: revisedContractValue(p.contractValue.toString(), p.variations.map((v) => ({ amount: v.amount.toString(), status: v.status }))),
    est: sum([p.estimatedDevCost, p.estimatedContractorCost, p.estimatedOtherCost].map((x) => x?.toString() ?? "0")),
  }));
  const withEstimates = contracts.filter((x) => !x.est.isZero());
  const cin = D(txs.find((t) => t.direction === "IN")?._sum.amountBase?.toString());
  const cout = D(txs.find((t) => t.direction === "OUT")?._sum.amountBase?.toString());
  return {
    contractValue: round2(sum(contracts.map((x) => x.revised))),
    revenueEarned: round2(D(earned._sum.amountBase?.toString())),
    moneyReceived: round2(D(received._sum.amountReceivedBase?.toString())),
    pendingPayments: round2(D(pending._sum.balanceDue?.toString())),
    totalExpenses: round2(D(expenses._sum.amountBase?.toString())),
    netCashMovement: round2(cin.minus(cout)),
    estimatedProjectProfit: withEstimates.length ? round2(sum(withEstimates.map((x) => x.revised.minus(x.est)))) : null,
    estimatedProjectsCount: withEstimates.length,
    actualProjectProfit: prof.totals.grossProfit,
  };
}

// ---------------------------------------------------------------------------
// Receivables (PRD §11.3)
// ---------------------------------------------------------------------------

export async function receivablesReport(ctx: Ctx, asOf = new Date(), db: PrismaClient = prisma) {
  assertCan(ctx, "invoice.view");
  await refreshOverdue(ctx.companyId, asOf, db);
  const rows = await db.invoice.findMany({
    where: { companyId: ctx.companyId, documentType: { in: RECEIVABLE_TYPES }, status: { in: ["ISSUED", "PARTIALLY_PAID", "OVERDUE"] } },
    include: { client: { select: { clientName: true } }, project: { select: { projectName: true } } },
    orderBy: [{ dueDate: "asc" }],
  });
  const lines = rows.map((i) => ({
    id: i.id, client: i.client.clientName, project: i.project?.projectName ?? "", invoiceNumber: i.invoiceNumber ?? "", invoiceDate: i.invoiceDate, dueDate: i.dueDate,
    total: D(i.totalAmount.toString()), paid: D(i.amountPaid.toString()).plus(i.amountCredited.toString()), outstanding: D(i.balanceDue.toString()),
    daysOverdue: daysOverdue(i.dueDate, asOf), bucket: agingBucket(i.dueDate, asOf),
  }));
  const buckets = (["CURRENT", "1_30", "31_60", "61_90", "90_PLUS"] as AgingBucket[]).map((b) => ({ bucket: b, amount: sum(lines.filter((l) => l.bucket === b).map((l) => l.outstanding)) }));
  const byClient = new Map<string, Decimal>();
  for (const l of lines) byClient.set(l.client, (byClient.get(l.client) ?? D(0)).plus(l.outstanding));
  return { lines, buckets, total: sum(lines.map((l) => l.outstanding)), byClient: [...byClient.entries()].map(([client, amount]) => ({ client, amount })).sort((a, b) => b.amount.comparedTo(a.amount)) };
}

// ---------------------------------------------------------------------------
// Cash flow & monthly report (PRD §10.3, §11.5)
// ---------------------------------------------------------------------------

export async function cashFlowReport(ctx: Ctx, range: DateRange, db: PrismaClient = prisma) {
  assertCan(ctx, "report.view");
  const dayBefore = new Date(range.from.getTime() - 86_400_000);
  const [opening, closing, txs] = await Promise.all([
    accountBalances(ctx.companyId, dayBefore, db),
    accountBalances(ctx.companyId, range.to, db),
    db.transaction.groupBy({ by: ["transactionType", "direction"], where: { companyId: ctx.companyId, status: "POSTED", transactionDate: { gte: range.from, lte: range.to } }, _sum: { amountBase: true } }),
  ]);
  // Accounts opened after the period start count their opening balance as of their opening date.
  const openingTotal = sum(opening.map((a) => (a.openingDate <= dayBefore ? a.balance : D(0))));
  const newAccounts = sum(opening.filter((a) => a.openingDate > dayBefore && a.openingDate <= range.to).map((a) => a.openingBalance.toString()));
  const g = (type: string, dir: "IN" | "OUT") => round2(D(txs.find((t) => t.transactionType === type && t.direction === dir)?._sum.amountBase?.toString()));
  const lines = [
    { label: "Client payments received", amount: g("CLIENT_PAYMENT", "IN").minus(g("CLIENT_PAYMENT", "OUT")), group: "Operating" },
    { label: "Expenses paid", amount: g("EXPENSE_PAYMENT", "OUT").negated(), group: "Operating" },
    { label: "Refunds to clients", amount: g("REFUND", "OUT").minus(g("REFUND", "IN")).negated(), group: "Operating" },
    { label: "Other income", amount: g("OTHER_INCOME", "IN").minus(g("OTHER_INCOME", "OUT")), group: "Operating" },
    { label: "Other payments", amount: g("OTHER_EXPENSE", "OUT").minus(g("OTHER_EXPENSE", "IN")).negated(), group: "Operating" },
    { label: "Owner contributions", amount: g("OWNER_CONTRIBUTION", "IN").minus(g("OWNER_CONTRIBUTION", "OUT")), group: "Owner & financing" },
    { label: "Founder withdrawals", amount: g("FOUNDER_WITHDRAWAL", "OUT").minus(g("FOUNDER_WITHDRAWAL", "IN")).negated(), group: "Owner & financing", restricted: true },
    { label: "Loans received", amount: g("LOAN_RECEIVED", "IN").minus(g("LOAN_RECEIVED", "OUT")), group: "Owner & financing" },
    { label: "Loan repayments", amount: g("LOAN_REPAYMENT", "OUT").minus(g("LOAN_REPAYMENT", "IN")).negated(), group: "Owner & financing" },
  ];
  const net = sum(lines.map((l) => l.amount));
  const transfersImbalance = g("BANK_TRANSFER", "IN").minus(g("BANK_TRANSFER", "OUT"));
  return {
    openingBalance: round2(openingTotal.plus(newAccounts)),
    lines: lines.map((l) => (l.restricted && !can(ctx, "restricted.view") ? { ...l, label: "Owner withdrawals (restricted)" } : l)),
    operating: sum(lines.filter((l) => l.group === "Operating").map((l) => l.amount)),
    financing: sum(lines.filter((l) => l.group !== "Operating").map((l) => l.amount)),
    netCashMovement: net,
    transfers: g("BANK_TRANSFER", "OUT"),
    transfersImbalance,
    closingBalance: round2(sum(closing.map((a) => (a.openingDate <= range.to ? a.balance : D(0))))),
    accounts: closing.map((a) => {
      const o = opening.find((x) => x.id === a.id)!;
      return { name: a.accountName, opening: a.openingDate <= dayBefore ? o.balance : a.openingDate <= range.to ? D(a.openingBalance.toString()) : D(0), closing: a.openingDate <= range.to ? a.balance : D(0) };
    }),
  };
}

export async function monthlyReport(ctx: Ctx, month: Date, db: PrismaClient = prisma) {
  assertCan(ctx, "report.view");
  const range = { from: utc(month.getUTCFullYear(), month.getUTCMonth(), 1), to: endOfMonth(month) };
  const [cash, series, paid, ar] = await Promise.all([
    cashFlowReport(ctx, range, db),
    monthlySeries(ctx, range, db),
    db.transaction.aggregate({ where: { companyId: ctx.companyId, status: "POSTED", transactionType: "EXPENSE_PAYMENT", direction: "OUT", transactionDate: { gte: range.from, lte: range.to } }, _sum: { amountBase: true } }),
    receivablesReport(ctx, range.to, db),
  ]);
  const s = series[0];
  return {
    month: range.from,
    label: range.from.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }),
    openingCash: cash.openingBalance,
    revenueEarned: s.earned,
    invoiced: s.invoiced,
    paymentsReceived: s.received,
    expensesIncurred: s.expenses,
    expensesPaid: round2(D(paid._sum.amountBase?.toString())),
    netProfit: s.earned.minus(s.expenses),
    netCashMovement: cash.netCashMovement,
    closingCash: cash.closingBalance,
    pendingReceivables: ar.total,
    overdueReceivables: sum(ar.lines.filter((l) => l.bucket !== "CURRENT").map((l) => l.outstanding)),
    cash,
  };
}

/** Recent money movements for the dashboard (restricted hidden). */
export async function recentTransactions(ctx: Ctx, take = 10, db: PrismaClient = prisma) {
  const where: Prisma.TransactionWhereInput = { companyId: ctx.companyId, ...(can(ctx, "restricted.view") ? {} : { isRestricted: false }) };
  return db.transaction.findMany({ where, orderBy: [{ transactionDate: "desc" }, { createdAt: "desc" }], take, include: { financialAccount: { select: { accountName: true } } } });
}
