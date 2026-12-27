/**
 * Every report as one table shape (screen, CSV, Excel and PDF all read this),
 * so an export can never disagree with what's on screen.
 */
import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { assertCan, can, type Action, type Actor } from "@/lib/permissions";
import { D, Decimal, sum } from "@/lib/financial/money";
import type { TableData } from "@/lib/export/tables";
import { restrictedFilter } from "@/modules/expenses/expense.service";
import { cashFlowReport, expenseBreakdown, monthlyReport, monthlySeries, projectProfitability, receivablesReport, type DateRange } from "./report.service";

type Ctx = Actor & { companyId: string };

export const REPORTS = {
  monthly: { label: "Monthly summary", permission: "report.viewAll", hint: "One month at a glance: earned, invoiced, received, spent, cash." },
  revenue: { label: "Revenue", permission: "report.view", hint: "Earned vs invoiced vs received, month by month." },
  profitability: { label: "Project profitability", permission: "report.viewAll", hint: "Earned minus direct costs and a fair share of overhead." },
  receivables: { label: "Receivables aging", permission: "invoice.view", hint: "Who owes us, and for how long." },
  expenses: { label: "Expenses", permission: "report.view", hint: "Approved spending by category, and each expense." },
  cashflow: { label: "Cash flow", permission: "report.view", hint: "Opening cash, money in and out by type, closing cash." },
} as const satisfies Record<string, { label: string; permission: Action; hint: string }>;
export type ReportKind = keyof typeof REPORTS;
export const isReportKind = (k: string | undefined): k is ReportKind => !!k && k in REPORTS;

const m = (v: Decimal | string | null | undefined) => (v == null ? null : D(v).toFixed(2));
const iso = (d?: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export async function buildReport(ctx: Ctx, kind: ReportKind, range: DateRange, label: string, db: PrismaClient = prisma): Promise<TableData> {
  assertCan(ctx, REPORTS[kind].permission);
  const subtitle = label;
  switch (kind) {
    case "revenue": {
      const s = await monthlySeries(ctx, range, db);
      return {
        title: "Revenue report", subtitle,
        columns: [{ label: "Month" }, { label: "Earned", kind: "money" }, { label: "Invoiced (net of credit notes)", kind: "money" }, { label: "Cash received", kind: "money" }, { label: "Clients owe at month end", kind: "money" }],
        rows: s.map((x) => [x.label, m(x.earned), m(x.invoiced), m(x.received), m(x.outstanding)]),
        totals: ["Total", m(sum(s.map((x) => x.earned))), m(sum(s.map((x) => x.invoiced))), m(sum(s.map((x) => x.received))), null],
        notes: ["Earned = work finished and confirmed. Received = money in the bank (TDS deducted by clients is not cash)."],
      };
    }
    case "profitability": {
      const p = await projectProfitability(ctx, range, db);
      return {
        title: "Project profitability", subtitle,
        columns: [{ label: "Project" }, { label: "Client" }, { label: "Earned", kind: "money" }, { label: "Direct costs", kind: "money" }, { label: "Share of overhead", kind: "money" }, { label: "Net profit", kind: "money" }, { label: "Margin", kind: "percent" }],
        rows: p.rows.map((r) => [`${r.projectName} (${r.projectCode})`, r.clientName, m(r.earned), m(r.directCosts), m(r.allocatedOverhead), m(r.netProfit), r.margin ? r.margin.toFixed(1) : null]),
        totals: ["Total", "", m(p.totals.earned), m(p.totals.directCosts), m(p.totals.overhead.minus(p.totals.unallocatedOverhead)), m(p.totals.netProfit), p.totals.earned.isZero() ? null : p.totals.netProfit.dividedBy(p.totals.earned).times(100).toFixed(1)],
        notes: [
          "Overhead (costs not tied to a project) is shared out in proportion to each project's earned revenue in the period.",
          ...(p.totals.unallocatedOverhead.isZero() ? [] : [`No revenue was earned in this period, so overhead of ₹${p.totals.unallocatedOverhead.toFixed(2)} is not shared out.`]),
        ],
      };
    }
    case "receivables": {
      const r = await receivablesReport(ctx, new Date(), db);
      const B: Record<string, string> = { CURRENT: "Not yet due", "1_30": "1–30 days", "31_60": "31–60 days", "61_90": "61–90 days", "90_PLUS": "90+ days" };
      return {
        title: "Receivables aging", subtitle: `As of today (period filter does not apply)`,
        summary: r.buckets.map((b) => [B[b.bucket], m(b.amount)!] as [string, string]),
        columns: [{ label: "Client" }, { label: "Invoice" }, { label: "Invoice date", kind: "date" }, { label: "Due", kind: "date" }, { label: "Total", kind: "money" }, { label: "Paid / credited", kind: "money" }, { label: "Outstanding", kind: "money" }, { label: "Days overdue", kind: "number" }, { label: "Bucket" }],
        rows: r.lines.map((l) => [l.client, l.invoiceNumber, iso(l.invoiceDate), iso(l.dueDate), m(l.total), m(l.paid), m(l.outstanding), l.daysOverdue || null, B[l.bucket]]),
        totals: ["Total", "", null, null, null, null, m(r.total), null, ""],
      };
    }
    case "expenses": {
      const [b, list] = await Promise.all([
        expenseBreakdown(ctx, range, db),
        db.expense.findMany({
          where: { companyId: ctx.companyId, approvalStatus: "APPROVED", expenseDate: { gte: range.from, lte: range.to }, ...restrictedFilter(ctx) },
          include: { category: { select: { name: true } }, vendor: { select: { name: true } }, allocations: { include: { project: { select: { projectName: true } } } } },
          orderBy: [{ expenseDate: "asc" }],
        }),
      ]);
      const hidden = b.total.minus(sum(list.map((e) => e.amountBase.toString())));
      return {
        title: "Expense report", subtitle,
        summary: [...b.rows.map((r) => [r.category, m(r.amount)!] as [string, string]), ["Total (before GST)", m(b.total)!], ["of which overhead", m(b.overhead)!]],
        columns: [{ label: "Date", kind: "date" }, { label: "Number" }, { label: "Category" }, { label: "Vendor / description" }, { label: "Charged to" }, { label: "Amount", kind: "money" }, { label: "GST", kind: "money" }, { label: "Paid?" }],
        rows: list.map((e) => [
          iso(e.expenseDate), e.expenseNumber ?? "", e.category.name, [e.vendor?.name, e.description].filter(Boolean).join(" — "),
          e.allocations.map((a) => a.project?.projectName ?? "Overhead").join(", "), m(e.amountBase.toString()), m(e.taxAmount.toString()), e.paymentStatus === "PAID" ? "Paid" : "Not paid",
        ]),
        totals: ["Total", "", "", "", "", m(sum(list.map((e) => e.amountBase.toString()))), m(sum(list.map((e) => e.taxAmount.toString()))), ""],
        notes: hidden.isZero() ? [] : [`₹${hidden.toFixed(2)} of restricted expenses (e.g. salaries) are included in the category totals but not listed.`],
      };
    }
    case "cashflow": {
      const c = await cashFlowReport(ctx, range, db);
      return {
        title: "Cash flow report", subtitle,
        summary: [["Opening cash (all accounts)", m(c.openingBalance)!], ["Net cash movement", m(c.netCashMovement)!], ["Closing cash", m(c.closingBalance)!]],
        columns: [{ label: "Group" }, { label: "Line" }, { label: "Amount", kind: "money" }],
        rows: [
          ...c.lines.map((l) => [l.group, l.label, m(l.amount)]),
          ["Accounts", "Transfers between our own accounts (net zero)", m(c.transfersImbalance)],
          ...c.accounts.map((a) => ["Accounts", `${a.name}: ${D(a.opening).toFixed(2)} → ${D(a.closing).toFixed(2)}`, m(D(a.closing).minus(a.opening))]),
        ],
        totals: ["", "Net cash movement", m(c.netCashMovement)],
        notes: ["Transfers between our own accounts move money but don't change the total.", "Positive = money in, negative = money out."],
      };
    }
    case "monthly": {
      const r = await monthlyReport(ctx, range.from, db);
      const prof = await projectProfitability(ctx, { from: r.month, to: new Date(Date.UTC(r.month.getUTCFullYear(), r.month.getUTCMonth() + 1, 0)) }, db);
      return {
        title: `Monthly financial report — ${r.label}`, subtitle: r.label,
        summary: [
          ["Opening cash", m(r.openingCash)!], ["Revenue earned", m(r.revenueEarned)!], ["Invoiced", m(r.invoiced)!], ["Payments received", m(r.paymentsReceived)!],
          ["Expenses incurred (before GST)", m(r.expensesIncurred)!], ["Expenses paid", m(r.expensesPaid)!], ["Profit (earned − expenses)", m(r.netProfit)!],
          ["Net cash movement", m(r.netCashMovement)!], ["Closing cash", m(r.closingCash)!], ["Clients owe us (end of month)", m(r.pendingReceivables)!], ["of which overdue", m(r.overdueReceivables)!],
        ],
        columns: [{ label: "Project" }, { label: "Earned", kind: "money" }, { label: "Direct costs", kind: "money" }, { label: "Overhead share", kind: "money" }, { label: "Net profit", kind: "money" }],
        rows: prof.rows.filter((x) => !x.earned.isZero() || !x.directCosts.isZero()).map((x) => [x.projectName, m(x.earned), m(x.directCosts), m(x.allocatedOverhead), m(x.netProfit)]),
        notes: ["Monthly report always covers one calendar month — the first month of the chosen period."],
      };
    }
  }
}

export function visibleReports(ctx: Actor) {
  return (Object.keys(REPORTS) as ReportKind[]).filter((k) => can(ctx, REPORTS[k].permission));
}
