/**
 * Non-refundable advances (company setting, on by default for Crawlers).
 *
 * Normally an advance is "held" and earned with the final delivery. When the
 * company's policy is that advances are never refunded, the advance is earned as
 * soon as its invoice is fully paid. Final delivery then earns only its own amount
 * (revenueOnConfirmation skips advances that are already CONFIRMED).
 * If the payment is voided, the advance goes back to "held".
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma, withFinancialTx } from "@/lib/db/prisma";
import { assertCan, type Actor } from "@/lib/permissions";
import { round2 } from "@/lib/financial/money";
import { writeAudit } from "@/modules/audit/audit";
import { assertPeriodOpen } from "@/modules/periods/periods";
import { BusinessError } from "@/lib/errors";
import { milestoneBilling } from "@/lib/financial/milestone-billing";

type Ctx = Actor & { companyId: string };
type Tx = Prisma.TransactionClient;
const NOTE = "Non-refundable advance earned on payment";

export async function advancesAreNonRefundable(tx: Tx | PrismaClient, companyId: string) {
  const s = await tx.companySettings.findUnique({ where: { companyId }, select: { nonRefundableAdvance: true } });
  return s?.nonRefundableAdvance ?? true;
}

/**
 * Still-held advances whose WHOLE amount is billed and paid — optionally only those
 * touched by some invoices. An advance billed in parts (₹50,000 of ₹1,37,500) is
 * earned once the last part is paid, not when the first one is.
 */
async function heldPaidAdvances(tx: Tx, companyId: string, invoiceIds?: string[]) {
  const candidates = await tx.projectMilestone.findMany({
    where: {
      companyId, isBillingOnly: true, status: { in: ["PENDING", "COMPLETED"] }, project: { status: "ACTIVE" },
      invoiceItems: { some: { invoice: { status: "PAID", ...(invoiceIds ? { id: { in: invoiceIds } } : {}) } } },
    },
    include: {
      project: { select: { currency: true } },
      invoiceItems: { select: { taxableAmount: true, invoice: { select: { id: true, invoiceNumber: true, status: true, documentType: true, totalAmount: true, amountPaid: true, amountCredited: true } } } },
    },
  });
  return candidates.filter((m) => milestoneBilling(m.amount.toString(), m.invoiceItems).fullyPaid);
}

async function earn(tx: Tx, ctx: Ctx, m: Awaited<ReturnType<typeof heldPaidAdvances>>[number], earnedOn: Date) {
  const amount = round2(m.amount.toString());
  const entry = await tx.revenueEntry.create({
    data: {
      companyId: ctx.companyId, projectId: m.projectId, milestoneId: m.id, source: "ADVANCE_RELEASE", earnedOn,
      amount: amount.toFixed(2), currency: m.project.currency, exchangeRate: "1", amountBase: amount.toFixed(2),
      note: `${NOTE}: ${m.milestoneName}`, createdById: ctx.userId,
    },
  });
  await tx.projectMilestone.update({ where: { id: m.id }, data: { status: "CONFIRMED", confirmedById: ctx.userId, confirmedAt: new Date() } });
  await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "revenue.post", entityType: "RevenueEntry", entityId: entry.id, newValues: { source: "ADVANCE_RELEASE", amount: amount.toFixed(2), reason: NOTE } });
}

/** Called inside a payment transaction after invoices are recomputed. */
export async function earnPaidAdvancesFor(tx: Tx, ctx: Ctx, invoiceIds: string[], paymentDate: Date) {
  if (!invoiceIds.length || !(await advancesAreNonRefundable(tx, ctx.companyId))) return 0;
  const list = await heldPaidAdvances(tx, ctx.companyId, invoiceIds);
  for (const m of list) await earn(tx, ctx, m, paymentDate);
  return list.length;
}

/** A voided payment re-opens the invoice: an advance earned by that payment goes back to "held". */
export async function reverseAdvancesFor(tx: Tx, ctx: Ctx, invoiceIds: string[], day: Date) {
  const earned = await tx.projectMilestone.findMany({
    where: {
      companyId: ctx.companyId, isBillingOnly: true, status: "CONFIRMED",
      invoiceItems: { some: { invoiceId: { in: invoiceIds }, invoice: { status: { not: "PAID" } } } },
      revenueEntries: { some: { note: { startsWith: NOTE } } },
      // only while the final delivery hasn't been confirmed
      project: { milestones: { none: { isFinal: true, status: "CONFIRMED" } } },
    },
    include: { project: { select: { currency: true } } },
  });
  for (const m of earned) {
    const amount = round2(m.amount.toString());
    const entry = await tx.revenueEntry.create({
      data: {
        companyId: ctx.companyId, projectId: m.projectId, milestoneId: m.id, source: "REVERSAL", earnedOn: day,
        amount: amount.negated().toFixed(2), currency: m.project.currency, exchangeRate: "1", amountBase: amount.negated().toFixed(2),
        note: `Advance back to held — payment voided: ${m.milestoneName}`, createdById: ctx.userId,
      },
    });
    await tx.projectMilestone.update({ where: { id: m.id }, data: { status: "PENDING", confirmedById: null, confirmedAt: null } });
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "revenue.post", entityType: "RevenueEntry", entityId: entry.id, newValues: { source: "REVERSAL", amount: amount.negated().toFixed(2) } });
  }
}

/**
 * Earn every paid advance that is still held (when the policy is switched on, or
 * from the project page). Dated the day the advance invoice was fully paid; if that
 * month is closed, dated today.
 */
export async function earnHeldPaidAdvances(ctx: Ctx, projectId?: string, db: PrismaClient = prisma, today = new Date()) {
  assertCan(ctx, "milestone.confirm");
  return withFinancialTx(async (tx) => {
    if (!(await advancesAreNonRefundable(tx, ctx.companyId))) throw new BusinessError("Turn on “Advances are non-refundable” in Settings first.");
    const list = (await heldPaidAdvances(tx, ctx.companyId)).filter((m) => !projectId || m.projectId === projectId);
    const day = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
    for (const m of list) {
      const last = await tx.paymentAllocation.findFirst({
        where: { invoice: { items: { some: { milestoneId: m.id } } }, payment: { status: "POSTED" } },
        orderBy: { payment: { paymentDate: "desc" } }, select: { payment: { select: { paymentDate: true } } },
      });
      let on = last?.payment.paymentDate ?? day;
      try {
        await assertPeriodOpen(tx, ctx.companyId, on);
      } catch {
        on = day;
      }
      await earn(tx, ctx, m, on);
    }
    return list.length;
  }, db);
}
