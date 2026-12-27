import { BusinessError } from "@/lib/errors";
/**
 * Closed periods (PRD §14.5): once a month is closed, nothing dated inside it
 * can be created or changed. Only the founder can reopen.
 */
import type { Db } from "@/lib/db/prisma";
import { monthStart } from "@/lib/financial/revenue";

export class PeriodClosedError extends BusinessError {}

export async function assertPeriodOpen(db: Db, companyId: string, date: Date) {
  const period = await db.financialPeriod.findUnique({
    where: { companyId_month: { companyId, month: monthStart(date) } },
  });
  if (period?.status === "CLOSED") {
    throw new PeriodClosedError(
      `${monthStart(date).toISOString().slice(0, 7)} is closed. Ask the founder to reopen it, or date this entry in an open month.`,
    );
  }
}

// ---------------------------------------------------------------------------
// Month-end close (PRD §10.4, §14.5) — founder only.
// ---------------------------------------------------------------------------
import type { PrismaClient } from "@prisma/client";
import { prisma, withFinancialTx } from "@/lib/db/prisma";
import { assertCan, type Actor } from "@/lib/permissions";
import { writeAudit } from "@/modules/audit/audit";

type Ctx = Actor & { companyId: string };
const monthEnd = (m: Date) => new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 0));

/** Things still open inside a month that should be sorted before closing it. */
export async function closeChecklist(companyId: string, month: Date, db: PrismaClient = prisma) {
  const from = monthStart(month);
  const to = monthEnd(from);
  const within = { gte: from, lte: to };
  const [draftInvoices, pendingExpenses, unpaidExpenses, unconfirmed, unallocated] = await Promise.all([
    db.invoice.count({ where: { companyId, status: { in: ["DRAFT", "PENDING_APPROVAL"] }, invoiceDate: within } }),
    db.expense.count({ where: { companyId, approvalStatus: { in: ["DRAFT", "PENDING_APPROVAL"] }, expenseDate: within } }),
    db.expense.count({ where: { companyId, approvalStatus: "APPROVED", paymentStatus: { not: "PAID" }, expenseDate: within } }),
    db.projectMilestone.count({ where: { companyId, status: "COMPLETED", completedAt: { lte: new Date(to.getTime() + 86_399_999) } } }),
    db.payment.count({ where: { companyId, status: "POSTED", unallocatedAmount: { gt: 0 }, paymentDate: within } }),
  ]);
  return [
    { key: "draftInvoices", label: "Invoices still in draft or waiting for approval", count: draftInvoices, blocking: true },
    { key: "pendingExpenses", label: "Expenses still in draft or waiting for approval", count: pendingExpenses, blocking: true },
    { key: "unconfirmed", label: "Milestones marked done but not yet confirmed (revenue not counted)", count: unconfirmed, blocking: false },
    { key: "unpaidExpenses", label: "Approved expenses not yet paid", count: unpaidExpenses, blocking: false },
    { key: "unallocated", label: "Payments with money not matched to an invoice", count: unallocated, blocking: false },
  ];
}

export async function listPeriods(companyId: string, now = new Date(), db: PrismaClient = prisma) {
  const cur = monthStart(now);
  // From the earliest money record (or company start), at most 24 months back.
  const [company, firstTx, firstInv, firstExp] = await Promise.all([
    db.company.findUniqueOrThrow({ where: { id: companyId }, select: { createdAt: true } }),
    db.transaction.findFirst({ where: { companyId }, orderBy: { transactionDate: "asc" }, select: { transactionDate: true } }),
    db.invoice.findFirst({ where: { companyId }, orderBy: { invoiceDate: "asc" }, select: { invoiceDate: true } }),
    db.expense.findFirst({ where: { companyId }, orderBy: { expenseDate: "asc" }, select: { expenseDate: true } }),
  ]);
  const first = monthStart(new Date(Math.min(company.createdAt.getTime(), ...[firstTx?.transactionDate, firstInv?.invoiceDate, firstExp?.expenseDate].filter((d): d is Date => !!d).map((d) => d.getTime()))));
  const count = Math.min(24, (cur.getUTCFullYear() - first.getUTCFullYear()) * 12 + cur.getUTCMonth() - first.getUTCMonth() + 1);
  const list = Array.from({ length: Math.max(1, count) }, (_, i) => new Date(Date.UTC(cur.getUTCFullYear(), cur.getUTCMonth() - i, 1)));
  const rows = await db.financialPeriod.findMany({ where: { companyId, month: { gte: list[list.length - 1] } } });
  const users = await db.user.findMany({ where: { id: { in: rows.flatMap((r) => [r.closedById, r.reopenedById]).filter((x): x is string => !!x) } }, select: { id: true, name: true } });
  const name = (id?: string | null) => users.find((u) => u.id === id)?.name ?? null;
  return list.map((m) => {
    const r = rows.find((x) => x.month.getTime() === m.getTime());
    return { month: m, status: r?.status ?? "OPEN", closedAt: r?.closedAt ?? null, closedBy: name(r?.closedById), reopenedAt: r?.reopenedAt ?? null, reopenedBy: name(r?.reopenedById), isCurrent: m.getTime() === cur.getTime() };
  });
}

export async function closePeriod(ctx: Ctx, monthISO: string, now = new Date(), db: PrismaClient = prisma) {
  assertCan(ctx, "period.close");
  if (!/^\d{4}-\d{2}(-\d{2})?$/.test(monthISO)) throw new BusinessError("Pick a month to close.");
  const month = monthStart(new Date(monthISO.slice(0, 7) + "-01T00:00:00Z"));
  if (month.getTime() >= monthStart(now).getTime()) {
    throw new BusinessError("You can only close a month after it has ended.");
  }
  const blocking = (await closeChecklist(ctx.companyId, month, db)).filter((c) => c.blocking && c.count > 0);
  if (blocking.length) throw new BusinessError(`Sort these out first: ${blocking.map((b) => `${b.count} ${b.label.toLowerCase()}`).join("; ")}.`);
  return withFinancialTx(async (tx) => {
    const existing = await tx.financialPeriod.findUnique({ where: { companyId_month: { companyId: ctx.companyId, month } } });
    if (existing?.status === "CLOSED") throw new BusinessError("That month is already closed.");
    const p = await tx.financialPeriod.upsert({
      where: { companyId_month: { companyId: ctx.companyId, month } },
      create: { companyId: ctx.companyId, month, status: "CLOSED", closedById: ctx.userId, closedAt: now },
      update: { status: "CLOSED", closedById: ctx.userId, closedAt: now },
    });
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "period.close", entityType: "FinancialPeriod", entityId: p.id, newValues: { month: monthISO.slice(0, 7) } });
    return p;
  }, db);
}

export async function reopenPeriod(ctx: Ctx, monthISO: string, reason: string, now = new Date(), db: PrismaClient = prisma) {
  assertCan(ctx, "period.reopen");
  if (!reason?.trim()) throw new BusinessError("Give a reason for reopening — it goes in the audit log.");
  const month = monthStart(new Date(monthISO.slice(0, 7) + "-01T00:00:00Z"));
  return withFinancialTx(async (tx) => {
    const p = await tx.financialPeriod.findUnique({ where: { companyId_month: { companyId: ctx.companyId, month } } });
    if (p?.status !== "CLOSED") throw new BusinessError("That month is not closed.");
    const u = await tx.financialPeriod.update({ where: { id: p.id }, data: { status: "OPEN", reopenedById: ctx.userId, reopenedAt: now } });
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "period.reopen", entityType: "FinancialPeriod", entityId: p.id, newValues: { month: monthISO.slice(0, 7), reason: reason.trim() } });
    return u;
  }, db);
}
