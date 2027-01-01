import { BusinessError } from "@/lib/errors";
/**
 * Projects, milestones and contract variations (PRD §5, Phase 2).
 *
 * Lifecycle:  DRAFT ──activate (founder)──▶ ACTIVE ⇄ ON_HOLD ──▶ COMPLETED
 *                                              └──cancel (founder)──▶ CANCELLED
 * Milestone plan can be edited only while DRAFT. After that the contract value
 * changes only through approved variations (PRD §5.5).
 */
import type { Prisma, PrismaClient, ProjectStatus } from "@prisma/client";
import { z } from "zod";
import { prisma, withFinancialTx } from "@/lib/db/prisma";
import { assertCan, type Actor } from "@/lib/permissions";
import { D, round2, sum, toBase } from "@/lib/financial/money";
import {
  monthStart, projectMoneySummary, revenueOnCancellation, revisedContractValue, serviceMonthsToRecognise, validateMilestonePlan,
} from "@/lib/financial/revenue";
import { dateString, money, optionalDate, optionalMoney, optionalText, parse, ValidationError } from "@/lib/validation/common";
import { resolveMilestoneAmounts } from "@/lib/financial/milestones";
import { writeAudit } from "@/modules/audit/audit";
import { assertPeriodOpen } from "@/modules/periods/periods";

type Ctx = Actor & { companyId: string };

export class ProjectRuleError extends BusinessError {}

export const PROJECT_TYPES = [
  "WEBSITE_DEVELOPMENT", "SOFTWARE_DEVELOPMENT", "MOBILE_APP_DEVELOPMENT", "SAAS_DEVELOPMENT", "SEO",
  "PERFORMANCE_MARKETING", "MAINTENANCE", "CONSULTING", "OTHER",
] as const;

const pct = z
  .preprocess((v) => (v == null ? "" : v), z.string())
  .transform((s) => s.trim().replace(/[%\s]/g, ""))
  .refine((s) => s === "" || /^\d{1,3}(\.\d{1,4})?$/.test(s), "Enter a percentage like 30 or 12.5");

const milestoneRow = z
  .object({
    milestoneName: z.string().trim().min(1, "Name each milestone").max(150),
    description: optionalText(500),
    /** AMOUNT = fixed ₹; PERCENT = % of the contract value (amount is calculated). */
    unit: z.enum(["AMOUNT", "PERCENT"]).default("AMOUNT"),
    amount: z.preprocess((v) => (v == null ? "" : v), z.string()).transform((s) => s.trim().replace(/[,₹\s]/g, "")),
    percentage: pct,
    dueDate: optionalDate,
    isBillingOnly: z.boolean().default(false),
    isFinal: z.boolean().default(false),
  })
  .superRefine((m, ctx) => {
    if (m.unit === "AMOUNT") {
      if (!/^\d{1,14}(\.\d{1,2})?$/.test(m.amount) || D(m.amount).lte(0)) ctx.addIssue({ code: "custom", path: ["amount"], message: "Enter an amount like 150000" });
    } else if (m.percentage === "" || D(m.percentage).lte(0) || D(m.percentage).gt(100)) {
      ctx.addIssue({ code: "custom", path: ["percentage"], message: "Enter a percentage between 0 and 100" });
    }
  });

/** Turns ₹ / % rows into stored milestone rows (amount always set; % kept for editing). */
function milestoneRows(d: { contractValue: string; milestones: z.output<typeof milestoneRow>[] }, companyId: string) {
  const amounts = resolveMilestoneAmounts(
    d.contractValue,
    d.milestones.map((m) => ({ unit: m.unit, amount: m.unit === "AMOUNT" ? m.amount : null, percentage: m.unit === "PERCENT" ? m.percentage : null })),
  );
  return d.milestones.map((m, i) => ({
    companyId,
    sequence: i + 1,
    milestoneName: m.milestoneName,
    description: m.description,
    amount: amounts[i].toFixed(2),
    percentage: m.unit === "PERCENT" ? m.percentage : null,
    dueDate: m.dueDate,
    isBillingOnly: m.isBillingOnly,
    isFinal: m.isFinal,
  }));
}

export const projectSchema = z
  .object({
    clientId: z.string().min(1, "Pick a client"),
    projectCode: z.string().trim().min(2, "Enter a project code").max(30).regex(/^[A-Za-z0-9/_-]+$/, "Use letters, numbers, - / _ only"),
    projectName: z.string().trim().min(2, "Enter the project name").max(200),
    projectType: z.enum(PROJECT_TYPES),
    billingType: z.enum(["MILESTONE", "MONTHLY"]),
    description: optionalText(2000),
    contractValue: money(),
    monthlyFee: optionalMoney,
    startDate: dateString,
    expectedCompletionDate: optionalDate,
    projectManagerId: optionalText(40),
    estimatedDevCost: optionalMoney,
    estimatedContractorCost: optionalMoney,
    estimatedOtherCost: optionalMoney,
    internalNotes: optionalText(2000),
    milestones: z.array(milestoneRow).max(30).default([]),
  })
  .superRefine((p, ctx) => {
    if (p.expectedCompletionDate && p.expectedCompletionDate < p.startDate) {
      ctx.addIssue({ code: "custom", path: ["expectedCompletionDate"], message: "Completion date is before the start date" });
    }
    if (p.billingType === "MONTHLY" && !p.monthlyFee) {
      ctx.addIssue({ code: "custom", path: ["monthlyFee"], message: "Enter the monthly fee" });
    }
    if (p.billingType === "MONTHLY" && p.milestones.length > 0) {
      ctx.addIssue({ code: "custom", path: ["milestones"], message: "Monthly projects don't use milestones" });
    }
    if (p.milestones.filter((m) => m.isFinal).length > 1) {
      ctx.addIssue({ code: "custom", path: ["milestones"], message: "Only one milestone can be the final delivery" });
    }
    if (p.milestones.some((m) => m.isFinal && m.isBillingOnly)) {
      ctx.addIssue({ code: "custom", path: ["milestones"], message: "The final milestone cannot be an advance" });
    }
  });

/** Raw form values; validated by projectSchema. */
export type ProjectInput = Record<string, unknown>;

function projectData(d: z.output<typeof projectSchema>) {
  const { milestones: _m, ...rest } = d;
  void _m;
  return { ...rest, monthlyFee: d.billingType === "MONTHLY" ? d.monthlyFee : null, currency: "INR" };
}

async function assertMembers(db: Prisma.TransactionClient, ctx: Ctx, d: z.output<typeof projectSchema>) {
  const client = await db.client.findFirst({ where: { id: d.clientId, companyId: ctx.companyId } });
  if (!client) throw new ValidationError({ clientId: "Client not found" });
  if (d.projectManagerId) {
    const pm = await db.companyUser.findFirst({ where: { companyId: ctx.companyId, userId: d.projectManagerId } });
    if (!pm) throw new ValidationError({ projectManagerId: "Project manager must be a team member" });
  }
  const dup = await db.project.findFirst({ where: { companyId: ctx.companyId, projectCode: d.projectCode } });
  return dup;
}

export async function suggestProjectCode(companyId: string, db: PrismaClient = prisma) {
  const n = (await db.project.count({ where: { companyId } })) + 1;
  return `PRJ-${String(n).padStart(4, "0")}`;
}

export async function createProject(ctx: Ctx, input: ProjectInput, db: PrismaClient = prisma) {
  assertCan(ctx, "project.manage");
  const d = parse(projectSchema, input);
  return db.$transaction(async (tx) => {
    if (await assertMembers(tx, ctx, d)) throw new ValidationError({ projectCode: "This project code is already used" });
    const project = await tx.project.create({
      data: {
        ...projectData(d),
        companyId: ctx.companyId,
        status: "DRAFT",
        milestones: { create: milestoneRows(d, ctx.companyId) },
      },
    });
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "project.create", entityType: "Project", entityId: project.id, newValues: d });
    return project;
  });
}

/** Full edit (incl. milestone plan) — only while the project is a Draft. */
export async function updateDraftProject(ctx: Ctx, id: string, input: ProjectInput, db: PrismaClient = prisma) {
  assertCan(ctx, "project.manage");
  const d = parse(projectSchema, input);
  return db.$transaction(async (tx) => {
    const before = await tx.project.findFirst({ where: { id, companyId: ctx.companyId }, include: { milestones: true } });
    if (!before) throw new ProjectRuleError("Project not found");
    if (before.status !== "DRAFT") throw new ProjectRuleError("Only draft projects can be fully edited. Use a variation to change the value.");
    const dup = await assertMembers(tx, ctx, d);
    if (dup && dup.id !== id) throw new ValidationError({ projectCode: "This project code is already used" });
    await tx.projectMilestone.deleteMany({ where: { projectId: id } });
    const project = await tx.project.update({
      where: { id },
      data: {
        ...projectData(d),
        milestones: { create: milestoneRows(d, ctx.companyId) },
      },
    });
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "project.update", entityType: "Project", entityId: id, oldValues: before, newValues: d });
    return project;
  });
}

/** Light edits allowed on a running project (no money fields). */
export async function updateProjectDetails(
  ctx: Ctx,
  id: string,
  input: { projectName: string; description?: string; expectedCompletionDate?: string; projectManagerId?: string; internalNotes?: string },
  db: PrismaClient = prisma,
) {
  assertCan(ctx, "project.manage");
  const d = parse(
    z.object({
      projectName: z.string().trim().min(2, "Enter the project name").max(200),
      description: optionalText(2000),
      expectedCompletionDate: optionalDate,
      projectManagerId: optionalText(40),
      internalNotes: optionalText(2000),
    }),
    { description: "", expectedCompletionDate: "", projectManagerId: "", internalNotes: "", ...input },
  );
  return db.$transaction(async (tx) => {
    const before = await tx.project.findFirst({ where: { id, companyId: ctx.companyId } });
    if (!before) throw new ProjectRuleError("Project not found");
    const p = await tx.project.update({ where: { id }, data: d });
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "project.update", entityType: "Project", entityId: id, oldValues: before, newValues: d });
    return p;
  });
}

/** Founder approves a draft: milestone plan must add up to the contract value. */
export async function activateProject(ctx: Ctx, id: string, db: PrismaClient = prisma) {
  assertCan(ctx, "project.approve");
  return db.$transaction(async (tx) => {
    const p = await tx.project.findFirst({ where: { id, companyId: ctx.companyId }, include: { milestones: true } });
    if (!p) throw new ProjectRuleError("Project not found");
    if (p.status !== "DRAFT") throw new ProjectRuleError("Only draft projects can be activated");
    if (p.billingType === "MILESTONE") {
      const check = validateMilestonePlan(p.milestones.map((m) => ({ ...m, amount: m.amount.toString() })), p.contractValue.toString());
      if (!check.ok) throw new ProjectRuleError(check.problems.join(". "));
    }
    const updated = await tx.project.update({ where: { id }, data: { status: "ACTIVE", approvedById: ctx.userId, approvedAt: new Date() } });
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "project.approve", entityType: "Project", entityId: id, newValues: { status: "ACTIVE" } });
    return updated;
  });
}

const ALLOWED: Partial<Record<ProjectStatus, ProjectStatus[]>> = {
  ACTIVE: ["ON_HOLD", "COMPLETED"],
  ON_HOLD: ["ACTIVE"],
  COMPLETED: ["ACTIVE"], // reopen
};

export async function changeProjectStatus(ctx: Ctx, id: string, to: "ACTIVE" | "ON_HOLD" | "COMPLETED", db: PrismaClient = prisma) {
  assertCan(ctx, "project.manage");
  return db.$transaction(async (tx) => {
    const p = await tx.project.findFirst({ where: { id, companyId: ctx.companyId }, include: { milestones: true } });
    if (!p) throw new ProjectRuleError("Project not found");
    if (!ALLOWED[p.status]?.includes(to)) throw new ProjectRuleError(`A ${p.status.toLowerCase().replace("_", " ")} project cannot be moved to ${to.toLowerCase().replace("_", " ")}`);
    if (p.status === "COMPLETED" && to === "ACTIVE") assertCan(ctx, "project.approve");
    if (to === "COMPLETED" && p.billingType === "MILESTONE") {
      const open = p.milestones.filter((m) => !m.isBillingOnly && m.status !== "CONFIRMED" && m.status !== "CANCELLED");
      if (open.length) throw new ProjectRuleError(`Confirm these milestones first: ${open.map((m) => m.milestoneName).join(", ")}`);
    }
    const updated = await tx.project.update({ where: { id }, data: { status: to } });
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "project.update", entityType: "Project", entityId: id, oldValues: { status: p.status }, newValues: { status: to } });
    return updated;
  });
}

/** Rule 4: founder cancels; unearned advance is kept (earned as fee) or refunded. */
export async function cancelProject(ctx: Ctx, id: string, decision: "KEEP" | "REFUND", reason: string, on = new Date(), db: PrismaClient = prisma) {
  assertCan(ctx, "project.approve");
  if (!reason.trim()) throw new ValidationError({ reason: "Give a reason for cancelling" });
  const summary = await getProjectSummary(ctx, id, db);
  return withFinancialTx(async (tx) => {
    const p = await tx.project.findFirst({ where: { id, companyId: ctx.companyId } });
    if (!p) throw new ProjectRuleError("Project not found");
    if (p.status === "CANCELLED" || p.status === "COMPLETED") throw new ProjectRuleError(`Project is already ${p.status.toLowerCase()}`);
    const day = new Date(Date.UTC(on.getUTCFullYear(), on.getUTCMonth(), on.getUTCDate()));
    const entries = revenueOnCancellation({ advanceHeld: summary.advanceHeld, decision, cancelledOn: day });
    if (entries.length) await assertPeriodOpen(tx, ctx.companyId, day);
    for (const e of entries) {
      await tx.revenueEntry.create({
        data: {
          companyId: ctx.companyId, projectId: id, source: "CANCELLATION", earnedOn: e.earnedOn, amount: e.amount.toFixed(2),
          amountBase: e.amount.toFixed(2), note: `${e.note}. Reason: ${reason.trim()}`, createdById: ctx.userId,
        },
      });
    }
    await tx.projectMilestone.updateMany({ where: { projectId: id, status: { in: ["PENDING", "COMPLETED"] } }, data: { status: "CANCELLED" } });
    const updated = await tx.project.update({ where: { id }, data: { status: "CANCELLED", internalNotes: [p.internalNotes, `Cancelled: ${reason.trim()} (advance: ${decision === "KEEP" ? "kept as fee" : "to be refunded"})`].filter(Boolean).join("\n") } });
    await writeAudit(tx, {
      companyId: ctx.companyId, userId: ctx.userId, action: "project.cancel", entityType: "Project", entityId: id,
      oldValues: { status: p.status }, newValues: { status: "CANCELLED", decision, reason, advanceHeld: summary.advanceHeld.toFixed(2) },
    });
    return { project: updated, keptAsFee: entries[0]?.amount ?? D(0) };
  }, db);
}

// ---------------------------------------------------------------------------
// Variations (PRD §5.5): only APPROVED variations change the contract value.
// ---------------------------------------------------------------------------

export async function createVariation(ctx: Ctx, projectId: string, input: { description: string; amount: string }, db: PrismaClient = prisma) {
  assertCan(ctx, "project.manage");
  const d = parse(z.object({ description: z.string().trim().min(3, "Describe the change").max(500), amount: money({ allowNegative: true }) }), input);
  return db.$transaction(async (tx) => {
    const p = await tx.project.findFirst({ where: { id: projectId, companyId: ctx.companyId } });
    if (!p) throw new ProjectRuleError("Project not found");
    if (p.status !== "ACTIVE" && p.status !== "ON_HOLD") throw new ProjectRuleError("Variations are for active projects. Edit the draft directly instead.");
    const n = (await tx.projectVariation.count({ where: { projectId } })) + 1;
    const v = await tx.projectVariation.create({
      data: { companyId: ctx.companyId, projectId, variationNumber: n, description: d.description, amount: d.amount, status: "PENDING_APPROVAL" },
    });
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "project.update", entityType: "ProjectVariation", entityId: v.id, newValues: d });
    return v;
  });
}

/**
 * Approving a variation:
 *  + amount: adds a new work milestone for the extra scope (earned when confirmed)
 *  − amount: reduces the final milestone (must still be pending and large enough)
 */
export async function decideVariation(ctx: Ctx, variationId: string, approve: boolean, db: PrismaClient = prisma) {
  assertCan(ctx, "project.approve");
  return db.$transaction(async (tx) => {
    const v = await tx.projectVariation.findFirst({ where: { id: variationId, companyId: ctx.companyId }, include: { project: { include: { milestones: true, variations: true } } } });
    if (!v) throw new ProjectRuleError("Variation not found");
    if (v.status !== "PENDING_APPROVAL") throw new ProjectRuleError("This variation was already decided");
    if (!approve) {
      await tx.projectVariation.update({ where: { id: v.id }, data: { status: "REJECTED", approvedById: ctx.userId, approvedAt: new Date() } });
      await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "project.update", entityType: "ProjectVariation", entityId: v.id, newValues: { status: "REJECTED" } });
      return;
    }
    const amount = D(v.amount.toString());
    const before = revisedContractValue(v.project.contractValue.toString(), v.project.variations.map((x) => ({ amount: x.amount.toString(), status: x.status })));
    if (v.project.billingType === "MILESTONE") {
      if (amount.gt(0)) {
        const seq = Math.max(0, ...v.project.milestones.map((m) => m.sequence)) + 1;
        await tx.projectMilestone.create({
          data: { companyId: ctx.companyId, projectId: v.projectId, sequence: seq, milestoneName: `Variation ${v.variationNumber}: ${v.description}`.slice(0, 150), amount: amount.toFixed(2) },
        });
      } else {
        const final = v.project.milestones.find((m) => m.isFinal);
        if (!final || final.status !== "PENDING" || D(final.amount.toString()).lte(amount.abs())) {
          throw new ProjectRuleError("To reduce the value, the final milestone must still be pending and larger than the reduction");
        }
        await tx.projectMilestone.update({ where: { id: final.id }, data: { amount: D(final.amount.toString()).plus(amount).toFixed(2), percentage: null } });
      }
    }
    await tx.projectVariation.update({ where: { id: v.id }, data: { status: "APPROVED", approvedById: ctx.userId, approvedAt: new Date() } });
    await writeAudit(tx, {
      companyId: ctx.companyId, userId: ctx.userId, action: "project.valuationChange", entityType: "Project", entityId: v.projectId,
      oldValues: { contractValueBefore: before.toFixed(2) }, newValues: { variation: v.variationNumber, amount: amount.toFixed(2) },
    });
  });
}

// ---------------------------------------------------------------------------
// Monthly retainers (Rule 3)
// ---------------------------------------------------------------------------

export async function recogniseServiceMonths(ctx: Ctx, projectId: string, asOf = new Date(), db: PrismaClient = prisma) {
  assertCan(ctx, "milestone.confirm");
  return withFinancialTx(async (tx) => {
    const p = await tx.project.findFirst({ where: { id: projectId, companyId: ctx.companyId }, include: { revenueEntries: true } });
    if (!p) throw new ProjectRuleError("Project not found");
    if (p.billingType !== "MONTHLY" || !p.monthlyFee) throw new ProjectRuleError("Only monthly projects earn by month");
    if (p.status !== "ACTIVE") throw new ProjectRuleError("Project must be Active");
    const drafts = serviceMonthsToRecognise({
      startDate: p.startDate,
      endDate: p.expectedCompletionDate,
      monthlyFee: p.monthlyFee.toString(),
      alreadyRecognised: p.revenueEntries.filter((e) => e.source === "SERVICE_MONTH" && e.serviceMonth).map((e) => e.serviceMonth!),
      asOf,
    });
    for (const d of drafts) {
      await assertPeriodOpen(tx, ctx.companyId, d.earnedOn);
      const e = await tx.revenueEntry.create({
        data: {
          companyId: ctx.companyId, projectId, source: "SERVICE_MONTH", serviceMonth: d.serviceMonth, earnedOn: d.earnedOn,
          amount: d.amount.toFixed(2), amountBase: toBase(d.amount, 1).toFixed(2), note: d.note, createdById: ctx.userId,
        },
      });
      await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "revenue.post", entityType: "RevenueEntry", entityId: e.id, newValues: { month: d.note, amount: d.amount.toFixed(2) } });
    }
    return drafts;
  }, db);
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

const INVOICED_TYPES = ["TAX_INVOICE", "ADVANCE_INVOICE", "FINAL_INVOICE", "DEBIT_NOTE"] as const;

export async function getProjectSummary(ctx: Ctx, id: string, db: PrismaClient = prisma) {
  const p = await db.project.findFirst({ where: { id, companyId: ctx.companyId }, include: { variations: true } });
  if (!p) throw new ProjectRuleError("Project not found");
  const [earned, invoices, allocations, costs] = await Promise.all([
    db.revenueEntry.aggregate({ where: { projectId: id }, _sum: { amountBase: true } }),
    db.invoice.findMany({
      where: { projectId: id, companyId: ctx.companyId, status: { notIn: ["DRAFT", "PENDING_APPROVAL", "CANCELLED"] } },
      select: { documentType: true, totalAmountBase: true },
    }),
    db.paymentAllocation.aggregate({ where: { invoice: { projectId: id }, payment: { status: "POSTED" } }, _sum: { allocatedAmount: true } }),
    db.expenseAllocation.aggregate({ where: { projectId: id, expense: { approvalStatus: "APPROVED" } }, _sum: { allocationAmount: true } }),
  ]);
  const invoiced = sum(invoices.filter((i) => (INVOICED_TYPES as readonly string[]).includes(i.documentType)).map((i) => i.totalAmountBase.toString())).minus(
    sum(invoices.filter((i) => i.documentType === "CREDIT_NOTE").map((i) => i.totalAmountBase.toString())),
  );
  const s = projectMoneySummary({
    originalContractValue: p.contractValue.toString(),
    variations: p.variations.map((v) => ({ amount: v.amount.toString(), status: v.status })),
    earned: D(earned._sum.amountBase?.toString()),
    invoiced,
    received: D(allocations._sum.allocatedAmount?.toString()),
    costs: D(costs._sum.allocationAmount?.toString()),
  });
  const estimatedCost = sum([p.estimatedDevCost, p.estimatedContractorCost, p.estimatedOtherCost].map((x) => x?.toString() ?? "0"));
  return {
    ...s,
    estimatedCost,
    estimatedProfit: estimatedCost.isZero() ? null : s.revisedContractValue.minus(estimatedCost),
    estimatedMargin: s.revisedContractValue.isZero() || estimatedCost.isZero() ? null : round2(s.revisedContractValue.minus(estimatedCost).dividedBy(s.revisedContractValue).times(100)),
  };
}

export async function getProject(ctx: Ctx, id: string, db: PrismaClient = prisma) {
  assertCan(ctx, "project.view");
  const project = await db.project.findFirst({
    where: { id, companyId: ctx.companyId },
    include: {
      client: true,
      milestones: {
        orderBy: { sequence: "asc" },
        include: {
          invoiceItems: {
            where: { invoice: { status: { not: "CANCELLED" }, documentType: { in: ["TAX_INVOICE", "ADVANCE_INVOICE", "FINAL_INVOICE", "DEBIT_NOTE"] } } },
            select: { taxableAmount: true, invoice: { select: { id: true, invoiceNumber: true, status: true, documentType: true, totalAmount: true, amountPaid: true, amountCredited: true, invoiceDate: true } } },
            orderBy: { invoice: { invoiceDate: "asc" } },
          },
        },
      },
      variations: { orderBy: { variationNumber: "asc" } },
      revenueEntries: { orderBy: { earnedOn: "desc" } },
    },
  });
  if (!project) return null;
  const [summary, members] = await Promise.all([
    getProjectSummary(ctx, id, db),
    db.companyUser.findMany({ where: { companyId: ctx.companyId, status: "ACTIVE" }, include: { user: true } }),
  ]);
  const names = new Map(members.map((m) => [m.userId, m.user.name]));
  return { project, summary, userName: (id?: string | null) => (id ? names.get(id) ?? "—" : "—"), members };
}

export async function listProjects(ctx: Ctx, opts: { q?: string; status?: string; clientId?: string } = {}, db: PrismaClient = prisma) {
  assertCan(ctx, "project.view");
  const q = opts.q?.trim();
  const statuses = ["DRAFT", "ACTIVE", "ON_HOLD", "COMPLETED", "CANCELLED"];
  const projects = await db.project.findMany({
    where: {
      companyId: ctx.companyId,
      ...(opts.status === "ARCHIVED" ? { archivedAt: { not: null } } : { archivedAt: null }),
      ...(opts.status && statuses.includes(opts.status) ? { status: opts.status as ProjectStatus } : {}),
      ...(opts.clientId ? { clientId: opts.clientId } : {}),
      ...(q ? { OR: [{ projectName: { contains: q, mode: "insensitive" } }, { projectCode: { contains: q, mode: "insensitive" } }, { client: { clientName: { contains: q, mode: "insensitive" } } }] } : {}),
    },
    include: {
      client: { select: { clientName: true } },
      variations: { select: { amount: true, status: true } },
      revenueEntries: { select: { amountBase: true } },
      milestones: { select: { status: true, isBillingOnly: true } },
    },
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    take: 500,
  });
  return projects.map((p) => {
    const revised = revisedContractValue(p.contractValue.toString(), p.variations.map((v) => ({ amount: v.amount.toString(), status: v.status })));
    const earned = sum(p.revenueEntries.map((r) => r.amountBase.toString()));
    const work = p.milestones.filter((m) => !m.isBillingOnly && m.status !== "CANCELLED");
    return {
      ...p,
      revised,
      earned,
      progress: revised.isZero() ? 0 : Math.min(100, Math.round(earned.dividedBy(revised).times(100).toNumber())),
      milestonesDone: work.filter((m) => m.status === "CONFIRMED").length,
      milestonesTotal: work.length,
      awaitingConfirmation: p.milestones.filter((m) => m.status === "COMPLETED").length,
    };
  });
}

export { monthStart };

// ---------------------------------------------------------------------------
// Archive: hide finished, cancelled, draft or unused projects from lists.
// Nothing is deleted — invoices, payments, revenue and reports stay as they are.
// ---------------------------------------------------------------------------

export async function archiveProject(ctx: Ctx, projectId: string, archive: boolean, db: PrismaClient = prisma) {
  assertCan(ctx, "project.manage");
  return db.$transaction(async (tx) => {
    const p = await tx.project.findFirst({ where: { id: projectId, companyId: ctx.companyId } });
    if (!p) throw new BusinessError("Project not found");
    if (archive) {
      if (p.archivedAt) return p;
      if (p.status === "ACTIVE" || p.status === "ON_HOLD") {
        const [invoices, payments, revenue, costs] = await Promise.all([
          tx.invoice.count({ where: { projectId, invoiceNumber: { not: null }, status: { not: "CANCELLED" } } }),
          tx.payment.count({ where: { projectId, status: "POSTED" } }),
          tx.revenueEntry.count({ where: { projectId } }),
          tx.expenseAllocation.count({ where: { projectId, expense: { approvalStatus: { in: ["PENDING_APPROVAL", "APPROVED"] } } } }),
        ]);
        if (invoices + payments + revenue + costs > 0) {
          throw new BusinessError("This project has invoices, payments or costs — mark it completed or cancel it first, then archive.");
        }
      }
    } else if (!p.archivedAt) return p;
    const u = await tx.project.update({ where: { id: p.id }, data: archive ? { archivedAt: new Date(), archivedById: ctx.userId } : { archivedAt: null, archivedById: null } });
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: archive ? "project.archive" : "project.unarchive", entityType: "Project", entityId: p.id, newValues: { status: p.status } });
    return u;
  });
}
