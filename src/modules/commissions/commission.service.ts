/**
 * Middlemen (agents) and their commission on projects.
 *
 * - The client price (project contract value) already includes the commission.
 *   It is never printed on quotations, invoices or receipts.
 * - The agent is paid out of what the client actually pays (rules in
 *   lib/financial/commission.ts). Each payout is an expense in the
 *   "Agent Commission" category charged to the project, so it goes through the
 *   normal approval and payment flow and reduces the project's profit.
 * - Only the founder and finance manager see commission details.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { BusinessError } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/permissions";
import { D, Decimal, round2, sum } from "@/lib/financial/money";
import { revisedContractValue } from "@/lib/financial/revenue";
import { clientPaidPercent, commissionDue, splitClientPrice, validateSteps, type PayoutStep } from "@/lib/financial/commission";
import { optionalText, parse, ValidationError } from "@/lib/validation/common";
import { writeAudit } from "@/modules/audit/audit";
import { RECEIVABLE_TYPES } from "@/modules/invoices/invoice.service";
import { decideExpense, markExpensePaid, saveDraftExpense, submitExpense } from "@/modules/expenses/expense.service";

type Ctx = Actor & { companyId: string };
type Db = PrismaClient | Prisma.TransactionClient;

export const COMMISSION_CATEGORY = "Agent Commission";
export const RULE_LABEL = {
  PROPORTIONAL: "Same % as the client pays",
  STEPS: "Custom steps",
  ON_FULL_PAYMENT: "After the client pays in full",
} as const;

// ---------------------------------------------------------------------------
// Agents
// ---------------------------------------------------------------------------

const agentSchema = z.object({
  name: z.string().trim().min(2, "Enter the agent's name").max(120),
  phone: optionalText(30),
  email: optionalText(120),
  pan: z.preprocess((v) => (typeof v === "string" ? v.trim().toUpperCase() : v), z.string().max(10).optional().transform((s) => s || null))
    .refine((s) => s === null || /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(s), "PAN should look like ABCDE1234F"),
  notes: optionalText(500),
});

export async function listAgents(ctx: Ctx, db: Db = prisma) {
  assertCan(ctx, "project.manage");
  return db.agent.findMany({ where: { companyId: ctx.companyId }, orderBy: [{ isActive: "desc" }, { name: "asc" }] });
}

export async function saveAgent(ctx: Ctx, input: Record<string, unknown>, id?: string, db: PrismaClient = prisma) {
  assertCan(ctx, "project.manage");
  const d = parse(agentSchema, input);
  const clash = await db.agent.findFirst({ where: { companyId: ctx.companyId, name: { equals: d.name, mode: "insensitive" }, ...(id ? { id: { not: id } } : {}) } });
  if (clash) throw new ValidationError({ name: "An agent with this name already exists" });
  return db.$transaction(async (tx) => {
    const a = id
      ? await tx.agent.update({ where: { id, companyId: ctx.companyId }, data: d })
      : await tx.agent.create({ data: { ...d, companyId: ctx.companyId } });
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: id ? "agent.update" : "agent.create", entityType: "Agent", entityId: a.id, newValues: d });
    return a;
  });
}

async function findOrCreateAgent(tx: Prisma.TransactionClient, ctx: Ctx, agentId: string, agentName: string) {
  if (agentId) {
    const a = await tx.agent.findFirst({ where: { id: agentId, companyId: ctx.companyId } });
    if (!a) throw new ValidationError({ agentId: "Agent not found" });
    return a;
  }
  const name = agentName.trim();
  if (name.length < 2) throw new ValidationError({ agentName: "Pick an agent or type a new agent's name" });
  const existing = await tx.agent.findFirst({ where: { companyId: ctx.companyId, name: { equals: name, mode: "insensitive" } } });
  if (existing) return existing;
  const a = await tx.agent.create({ data: { companyId: ctx.companyId, name } });
  await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "agent.create", entityType: "Agent", entityId: a.id, newValues: { name } });
  return a;
}

// ---------------------------------------------------------------------------
// Commission on a project
// ---------------------------------------------------------------------------

const stepsSchema = z.array(z.object({ atPercent: z.coerce.string(), payPercent: z.coerce.string() }));

export const commissionInputSchema = z
  .object({
    commissionEnabled: z.preprocess((v) => v === "1" || v === "on" || v === true, z.boolean()),
    agentId: z.string().default(""),
    agentName: z.string().default(""),
    commissionMode: z.enum(["PERCENT", "AMOUNT"]).default("PERCENT"),
    commissionValue: z.string().trim().default(""),
    payoutRule: z.enum(["PROPORTIONAL", "STEPS", "ON_FULL_PAYMENT"]).default("PROPORTIONAL"),
    payoutStepsJson: z.string().default("[]"),
    commissionNotes: optionalText(500),
  })
  .transform((d, ctx) => {
    let steps: PayoutStep[] = [];
    try {
      steps = stepsSchema.parse(JSON.parse(d.payoutStepsJson || "[]"));
    } catch {
      ctx.addIssue({ code: "custom", path: ["payoutSteps"], message: "Steps couldn't be read" });
    }
    return { ...d, steps };
  })
  .superRefine((d, ctx) => {
    if (!d.commissionEnabled) return;
    if (!d.agentId && d.agentName.trim().length < 2) ctx.addIssue({ code: "custom", path: ["agentName"], message: "Pick an agent or type a new agent's name" });
    const v = D(/^\d+(\.\d+)?$/.test(d.commissionValue) ? d.commissionValue : "0");
    if (v.lte(0)) ctx.addIssue({ code: "custom", path: ["commissionValue"], message: d.commissionMode === "PERCENT" ? "Enter the agent's %" : "Enter the commission amount" });
    if (d.commissionMode === "PERCENT" && v.gt(100)) ctx.addIssue({ code: "custom", path: ["commissionValue"], message: "At most 100%" });
    if (d.payoutRule === "STEPS") {
      const err = validateSteps(d.steps);
      if (err) ctx.addIssue({ code: "custom", path: ["payoutSteps"], message: err });
    }
  });
export type CommissionInput = z.output<typeof commissionInputSchema>;

export function parseCommissionInput(input: Record<string, unknown>): CommissionInput {
  return parse(commissionInputSchema, input);
}

/** Non-rejected payout expenses (requested, approved or paid). */
const activePayout = { approvalStatus: { in: ["PENDING_APPROVAL", "APPROVED"] as ("PENDING_APPROVAL" | "APPROVED")[] } };

/** Add, change or remove the commission on a project. */
export async function setProjectCommission(ctx: Ctx, projectId: string, d: CommissionInput, db: PrismaClient = prisma) {
  assertCan(ctx, "project.manage");
  return db.$transaction(async (tx) => {
    const project = await tx.project.findFirst({ where: { id: projectId, companyId: ctx.companyId }, include: { variations: true, commission: true } });
    if (!project) throw new BusinessError("Project not found");
    const existing = project.commission;
    const requested = existing
      ? sum((await tx.expense.findMany({ where: { commissionId: existing.id, ...activePayout }, select: { amount: true } })).map((e) => e.amount.toString()))
      : D(0);

    if (!d.commissionEnabled) {
      if (!existing) return null;
      if (requested.gt(0)) throw new BusinessError("This agent has already been paid or has a payout waiting — the commission can't be removed.");
      await tx.projectCommission.delete({ where: { id: existing.id } });
      await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "commission.remove", entityType: "Project", entityId: projectId, oldValues: existing });
      return null;
    }

    const agent = await findOrCreateAgent(tx, ctx, d.agentId, d.agentName);
    const clientPrice = revisedContractValue(project.contractValue.toString(), project.variations.map((v) => ({ amount: v.amount.toString(), status: v.status })));
    let commission: Decimal;
    try {
      commission = splitClientPrice(clientPrice, d.commissionMode, d.commissionValue).commission;
    } catch (e) {
      throw new ValidationError({ commissionValue: (e as Error).message });
    }
    if (commission.lt(requested)) throw new ValidationError({ commissionValue: `The agent has already been paid or requested ₹${requested.toFixed(2)} — the commission can't be less than that.` });

    const data = {
      agentId: agent.id, mode: d.commissionMode, value: d.commissionValue, payoutRule: d.payoutRule,
      payoutSteps: d.payoutRule === "STEPS" ? (d.steps.map((s) => ({ atPercent: String(s.atPercent), payPercent: String(s.payPercent) })) as Prisma.InputJsonValue) : undefined,
      notes: d.commissionNotes,
    };
    const c = existing
      ? await tx.projectCommission.update({ where: { id: existing.id }, data })
      : await tx.projectCommission.create({ data: { ...data, companyId: ctx.companyId, projectId, createdById: ctx.userId } });
    await writeAudit(tx, {
      companyId: ctx.companyId, userId: ctx.userId, action: existing ? "commission.update" : "commission.create", entityType: "Project", entityId: projectId,
      oldValues: existing, newValues: { ...data, agent: agent.name, commission: commission.toFixed(2) },
    });
    return c;
  });
}

/** Client money received for the project, excluding GST (TDS deducted by the client counts as received). */
async function receivedExGst(db: Db, companyId: string, projectId: string) {
  const allocs = await db.paymentAllocation.findMany({
    where: { companyId, payment: { status: "POSTED" }, invoice: { projectId, documentType: { in: RECEIVABLE_TYPES }, status: { not: "CANCELLED" } } },
    select: { allocatedAmount: true, invoice: { select: { subtotal: true, totalAmount: true } } },
  });
  return round2(sum(allocs.map((a) => {
    const total = D(a.invoice.totalAmount.toString());
    return total.isZero() ? D(0) : D(a.allocatedAmount.toString()).times(a.invoice.subtotal.toString()).dividedBy(total);
  })));
}

export async function commissionStatus(ctx: Ctx, projectId: string, db: Db = prisma) {
  assertCan(ctx, "project.manage");
  const c = await db.projectCommission.findFirst({
    where: { projectId, companyId: ctx.companyId },
    include: {
      agent: true,
      project: { include: { variations: { select: { amount: true, status: true } } } },
      payouts: { orderBy: { createdAt: "asc" }, select: { id: true, expenseNumber: true, expenseDate: true, amount: true, approvalStatus: true, paymentStatus: true, paidOn: true } },
    },
  });
  if (!c) return null;
  const clientPrice = revisedContractValue(c.project.contractValue.toString(), c.project.variations.map((v) => ({ amount: v.amount.toString(), status: v.status })));
  let commission = D(0);
  try {
    commission = splitClientPrice(clientPrice, c.mode, c.value.toString()).commission;
  } catch {
    /* contract reduced below a fixed commission: shown as 0 with a warning */
  }
  const received = await receivedExGst(db, ctx.companyId, projectId);
  const steps = (c.payoutSteps as PayoutStep[] | null) ?? null;
  const due = commissionDue({ commission, clientPrice, receivedExGst: received, rule: c.payoutRule, steps });
  const live = c.payouts.filter((p) => p.approvalStatus === "PENDING_APPROVAL" || p.approvalStatus === "APPROVED");
  const paid = sum(live.filter((p) => p.paymentStatus === "PAID").map((p) => p.amount.toString()));
  const waiting = sum(live.filter((p) => p.paymentStatus !== "PAID").map((p) => p.amount.toString()));
  return {
    id: c.id, agent: c.agent, mode: c.mode, value: D(c.value.toString()), payoutRule: c.payoutRule, steps, notes: c.notes,
    clientPrice, commission, ourPrice: clientPrice.minus(commission),
    received, paidPercent: clientPaidPercent(received, clientPrice),
    due, paid, waiting,
    /** What can be paid to the agent now. */
    available: Decimal.max(D(0), due.minus(paid).minus(waiting)),
    remaining: commission.minus(paid).minus(waiting),
    payouts: c.payouts,
  };
}

const payoutSchema = z.object({
  amount: z.string().transform((x) => x.trim().replace(/[,₹\s]/g, "")).pipe(z.string().regex(/^\d+(\.\d{1,2})?$/, "Enter the amount, e.g. 900")),
  payoutDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the date"),
  financialAccountId: z.string().default(""),
  paymentMethod: z.string().default("BANK_TRANSFER"),
  reference: optionalText(80),
});

/**
 * Pay the agent. Creates an "Agent Commission" expense on the project and sends
 * it for approval. The founder can pay at once (approve + pay in one step, logged
 * as a founder self-approval); others' requests wait in Approvals.
 */
export async function requestPayout(ctx: Ctx, projectId: string, input: Record<string, unknown>, db: PrismaClient = prisma) {
  assertCan(ctx, "project.manage");
  assertCan(ctx, "expense.record");
  const d = parse(payoutSchema, input);
  const st = await commissionStatus(ctx, projectId, db);
  if (!st) throw new BusinessError("This project has no agent commission.");
  const amount = D(d.amount);
  if (amount.lte(0)) throw new ValidationError({ amount: "Amount must be more than zero" });
  if (amount.gt(st.available)) {
    throw new ValidationError({ amount: st.available.isZero() ? "Nothing is due to the agent yet — it becomes due as the client pays." : `At most ₹${st.available.toFixed(2)} is due to the agent right now.` });
  }
  const payNow = ctx.role === "FOUNDER" && !!d.financialAccountId;

  let category = await db.expenseCategory.findFirst({ where: { companyId: ctx.companyId, name: COMMISSION_CATEGORY } });
  category ??= await db.expenseCategory.create({ data: { companyId: ctx.companyId, name: COMMISSION_CATEGORY } });
  const project = await db.project.findFirstOrThrow({ where: { id: projectId, companyId: ctx.companyId }, select: { projectName: true } });

  const ex = await saveDraftExpense(ctx, {
    expenseDate: d.payoutDate, categoryId: category.id, vendorName: st.agent.name,
    description: `Commission to ${st.agent.name} — ${project.projectName} (client paid ${st.paidPercent.toFixed(0)}%)`,
    amount: amount.toFixed(2), taxAmount: "0", costTo: "PROJECT", projectId, notes: d.reference ?? undefined,
  }, undefined, db);
  await db.expense.update({ where: { id: ex.id }, data: { commissionId: st.id } });
  await submitExpense(ctx, ex.id, db);
  if (payNow) {
    await decideExpense(ctx, ex.id, true, "Agent commission paid by founder", db);
    await markExpensePaid(ctx, ex.id, { paidOn: d.payoutDate, financialAccountId: d.financialAccountId, paymentMethod: d.paymentMethod, reference: d.reference ?? "" }, db);
  }
  return { expenseId: ex.id, paid: payNow };
}

/** All agents with their totals (Agents page). */
export async function agentSummaries(ctx: Ctx, db: PrismaClient = prisma) {
  assertCan(ctx, "project.manage");
  const agents = await db.agent.findMany({
    where: { companyId: ctx.companyId },
    include: { commissions: { select: { projectId: true, project: { select: { projectName: true, projectCode: true, status: true } } } } },
    orderBy: [{ isActive: "desc" }, { name: "asc" }],
  });
  return Promise.all(agents.map(async (a) => {
    const projects = (await Promise.all(a.commissions.map((c) => commissionStatus(ctx, c.projectId, db)))).filter((x): x is NonNullable<typeof x> => !!x);
    return {
      ...a,
      projects: projects.map((p, i) => ({ ...p, projectId: a.commissions[i].projectId, projectName: a.commissions[i].project.projectName, projectStatus: a.commissions[i].project.status })),
      totals: {
        commission: sum(projects.map((p) => p.commission)),
        paid: sum(projects.map((p) => p.paid)),
        waiting: sum(projects.map((p) => p.waiting)),
        available: sum(projects.map((p) => p.available)),
        remaining: sum(projects.map((p) => p.remaining)),
      },
    };
  }));
}

/** Values to pre-fill the commission inputs. */
export async function commissionFormValues(ctx: Ctx, projectId: string, db: Db = prisma) {
  const c = await db.projectCommission.findFirst({ where: { projectId, companyId: ctx.companyId } });
  if (!c) return undefined;
  return {
    enabled: true, agentId: c.agentId, mode: c.mode, value: D(c.value.toString()).toString(), payoutRule: c.payoutRule,
    steps: ((c.payoutSteps as PayoutStep[] | null) ?? []).map((s) => ({ atPercent: String(s.atPercent), payPercent: String(s.payPercent) })), notes: c.notes ?? "",
  };
}

export async function agentOptions(ctx: Ctx, db: Db = prisma) {
  return db.agent.findMany({ where: { companyId: ctx.companyId, isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } });
}
