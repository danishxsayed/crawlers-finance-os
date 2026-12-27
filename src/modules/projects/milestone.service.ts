/**
 * Milestone completion & confirmation — the moment revenue is earned.
 *   PM (or any finance user) marks COMPLETED  -> no revenue yet
 *   Founder / finance manager CONFIRMS         -> revenue entries posted
 */
import type { PrismaClient } from "@prisma/client";
import { prisma, withFinancialTx } from "@/lib/db/prisma";
import { assertCan, type Actor } from "@/lib/permissions";
import { assertCanMarkComplete, revenueOnConfirmation, RevenueRuleError } from "@/lib/financial/revenue";
import { toBase } from "@/lib/financial/money";
import { writeAudit } from "@/modules/audit/audit";
import { assertPeriodOpen } from "@/modules/periods/periods";

type Ctx = Actor & { companyId: string };

export async function markMilestoneComplete(ctx: Ctx, milestoneId: string, db: PrismaClient = prisma) {
  assertCan(ctx, "milestone.markComplete");
  return withFinancialTx(async (tx) => {
    const m = await tx.projectMilestone.findFirst({ where: { id: milestoneId, companyId: ctx.companyId } });
    if (!m) throw new RevenueRuleError("Milestone not found");
    assertCanMarkComplete({ ...m, amount: m.amount.toString() });
    const updated = await tx.projectMilestone.update({
      where: { id: m.id },
      data: { status: "COMPLETED", completedById: ctx.userId, completedAt: new Date() },
    });
    await writeAudit(tx, {
      companyId: ctx.companyId, userId: ctx.userId, action: "milestone.complete",
      entityType: "ProjectMilestone", entityId: m.id, oldValues: { status: m.status }, newValues: { status: "COMPLETED" },
    });
    return updated;
  }, db);
}

export async function confirmMilestone(ctx: Ctx, milestoneId: string, confirmedOn: Date, db: PrismaClient = prisma) {
  assertCan(ctx, "milestone.confirm");
  return withFinancialTx(async (tx) => {
    const target = await tx.projectMilestone.findFirst({
      where: { id: milestoneId, companyId: ctx.companyId },
      include: { project: { include: { milestones: true } } },
    });
    if (!target) throw new RevenueRuleError("Milestone not found");
    if (target.project.status !== "ACTIVE") throw new RevenueRuleError("Project must be Active");
    await assertPeriodOpen(tx, ctx.companyId, confirmedOn);

    const plan = target.project.milestones.map((m) => ({ ...m, amount: m.amount.toString() }));
    const drafts = revenueOnConfirmation(plan, milestoneId, confirmedOn);

    // TODO(Phase 2): use a stored project exchange rate for non-INR contracts.
    const rate = target.project.currency === "INR" ? "1" : null;
    if (!rate) throw new RevenueRuleError("Foreign-currency projects need an exchange rate (Phase 2)");

    for (const d of drafts) {
      const entry = await tx.revenueEntry.create({
        data: {
          companyId: ctx.companyId,
          projectId: target.projectId,
          milestoneId: d.milestoneId,
          source: d.source,
          earnedOn: d.earnedOn,
          amount: d.amount.toFixed(2),
          currency: target.project.currency,
          exchangeRate: rate,
          amountBase: toBase(d.amount, rate).toFixed(2),
          note: d.note,
          createdById: ctx.userId,
        },
      });
      await tx.projectMilestone.update({
        where: { id: d.milestoneId! },
        data: { status: "CONFIRMED", confirmedById: ctx.userId, confirmedAt: new Date() },
      });
      await writeAudit(tx, {
        companyId: ctx.companyId, userId: ctx.userId, action: "revenue.post",
        entityType: "RevenueEntry", entityId: entry.id, newValues: { source: d.source, amount: d.amount.toFixed(2) },
      });
    }
    await writeAudit(tx, {
      companyId: ctx.companyId, userId: ctx.userId, action: "milestone.confirm",
      entityType: "ProjectMilestone", entityId: milestoneId, oldValues: { status: target.status }, newValues: { status: "CONFIRMED" },
    });
    return drafts;
  }, db);
}
