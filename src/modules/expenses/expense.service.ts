/**
 * Expenses (PRD §9, Phase 4).
 *
 *   DRAFT ──submit──▶ PENDING_APPROVAL ──approve──▶ APPROVED ──mark paid──▶ (payment status PAID)
 *     ▲                    │ reject
 *     └── REJECTED ◀───────┘   (can be edited and sent again)
 *
 * - Approver depends on the amount: below the threshold (Settings, default ₹10,000) a
 *   finance manager; at or above it, the founder. Nobody approves their own expense
 *   except the founder (flagged in the audit log).
 * - Amount = cost before GST (this is what hits project profit). GST on the bill is
 *   kept separately (input tax credit). The bank pays amount + GST.
 * - Cost can go to company overhead, one project, or be split by % or ₹.
 * - Salaries are "restricted": accountants only see them with an explicit grant.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { prisma, withFinancialTx } from "@/lib/db/prisma";
import { BusinessError } from "@/lib/errors";
import { assertCan, can, canDecideApproval, requiredRoleForExpense, type Actor } from "@/lib/permissions";
import { D, round2, sum } from "@/lib/financial/money";
import { splitExpense, type SplitInput } from "@/lib/financial/expense-allocation";
import { blank, dateString, optionalText, parse, ValidationError } from "@/lib/validation/common";
import { writeAudit } from "@/modules/audit/audit";
import { assertPeriodOpen } from "@/modules/periods/periods";
import { nextSequenceNumber } from "@/modules/invoices/numbering.service";

type Ctx = Actor & { companyId: string };

export class ExpenseRuleError extends BusinessError {}

export const DEFAULT_CATEGORIES: { name: string; isRestricted?: boolean }[] = [
  { name: "Salaries", isRestricted: true },
  { name: "Contractor Payments" },
  { name: "Software Subscriptions" },
  { name: "Hosting and Infrastructure" },
  { name: "Marketing and Advertising" },
  { name: "Office Expenses" },
  { name: "Travel" },
  { name: "Equipment" },
  { name: "Professional Fees" },
  { name: "Bank Charges" },
  { name: "Taxes" },
  { name: "Agent Commission" },
  { name: "Other" },
];

export async function ensureExpenseCategories(companyId: string, db: PrismaClient = prisma) {
  if ((await db.expenseCategory.count({ where: { companyId } })) > 0) return;
  await db.expenseCategory.createMany({
    data: DEFAULT_CATEGORIES.map((c) => ({ companyId, name: c.name, isRestricted: c.isRestricted ?? false })),
    skipDuplicates: true,
  });
}

/** Accountants without the grant never see restricted (salary) expenses. */
export function restrictedFilter(ctx: Ctx): Prisma.ExpenseWhereInput {
  return can(ctx, "restricted.view") ? {} : { category: { isRestricted: false } };
}

const money = (msg = "Enter an amount like 15000") =>
  blank(z.string())
    .transform((s) => s.trim().replace(/[,₹\s]/g, "") || "0")
    .refine((s) => /^\d{1,14}(\.\d{1,2})?$/.test(s), msg);

export const expenseSchema = z
  .object({
    expenseDate: dateString,
    categoryId: z.string().min(1, "Pick a category"),
    vendorName: optionalText(200),
    description: z.string().trim().min(3, "Describe the expense").max(500),
    amount: money(),
    taxAmount: money("Enter the GST amount, or leave empty"),
    billNumber: optionalText(60),
    notes: optionalText(1000),
    /** OVERHEAD = company cost, PROJECT = one project, SPLIT = several (by % or ₹) */
    costTo: z.enum(["OVERHEAD", "PROJECT", "SPLIT"]).default("OVERHEAD"),
    projectId: optionalText(40),
    splitBy: z.enum(["PERCENT", "AMOUNT"]).default("PERCENT"),
    splits: z.array(z.object({ projectId: z.string().default(""), value: z.string().default("") })).default([]),
  })
  .superRefine((d, ctx) => {
    if (D(d.amount).lte(0)) ctx.addIssue({ code: "custom", path: ["amount"], message: "Amount must be more than zero" });
    if (d.costTo === "PROJECT" && !d.projectId) ctx.addIssue({ code: "custom", path: ["projectId"], message: "Pick the project" });
    if (d.costTo === "SPLIT" && d.splits.filter((s) => s.value.trim()).length < 2) ctx.addIssue({ code: "custom", path: ["splits"], message: "Add at least two lines to split" });
  });

/** Cost split → allocation rows (always add up exactly to the amount). */
function allocationRows(d: z.output<typeof expenseSchema>) {
  if (d.costTo === "OVERHEAD") return splitExpense(d.amount, []);
  if (d.costTo === "PROJECT") return splitExpense(d.amount, [{ projectId: d.projectId, amount: d.amount }]);
  const splits: SplitInput[] = d.splits
    .filter((s) => s.value.trim())
    .map((s) => ({
      projectId: s.projectId || null,
      ...(d.splitBy === "PERCENT" ? { percentage: s.value.replace(/[%\s]/g, "") } : { amount: s.value.replace(/[,₹\s]/g, "") }),
    }));
  try {
    return splitExpense(d.amount, splits);
  } catch (e) {
    throw new ValidationError({ splits: (e as Error).message });
  }
}

async function findOrCreateVendor(tx: Prisma.TransactionClient, companyId: string, name: string | null) {
  if (!name) return null;
  const existing = await tx.vendor.findFirst({ where: { companyId, name: { equals: name, mode: "insensitive" } } });
  return existing ?? (await tx.vendor.create({ data: { companyId, name } }));
}

export async function saveDraftExpense(ctx: Ctx, input: Record<string, unknown>, id?: string, db: PrismaClient = prisma) {
  assertCan(ctx, "expense.record");
  const d = parse(expenseSchema, input);
  const rows = allocationRows(d);
  return db.$transaction(async (tx) => {
    // A draft in a closed month could never be sent on — say so now, not at approval.
    await assertPeriodOpen(tx, ctx.companyId, d.expenseDate);
    const category = await tx.expenseCategory.findFirst({ where: { id: d.categoryId, companyId: ctx.companyId, isActive: true } });
    if (!category) throw new ValidationError({ categoryId: "Category not found" });
    if (category.isRestricted && !can(ctx, "restricted.view")) throw new ValidationError({ categoryId: "You can't record expenses in this category" });
    const projectIds = rows.map((r) => r.projectId).filter((x): x is string => !!x);
    if (projectIds.length) {
      const n = await tx.project.count({ where: { id: { in: projectIds }, companyId: ctx.companyId, status: { not: "CANCELLED" } } });
      if (n !== new Set(projectIds).size) throw new ValidationError({ projectId: "Project not found" });
    }
    if (id) {
      const ex = await tx.expense.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!ex) throw new ExpenseRuleError("Expense not found");
      if (!["DRAFT", "REJECTED"].includes(ex.approvalStatus)) throw new ExpenseRuleError("Only drafts or rejected expenses can be edited");
    }
    const vendor = await findOrCreateVendor(tx, ctx.companyId, d.vendorName);
    const data = {
      expenseDate: d.expenseDate, categoryId: category.id, vendorId: vendor?.id ?? null, description: d.description,
      amount: d.amount, taxAmount: d.taxAmount, currency: "INR", exchangeRate: "1", amountBase: d.amount,
      billNumber: d.billNumber, notes: d.notes, approvalStatus: "DRAFT" as const,
    };
    let exp;
    if (id) {
      await tx.expenseAllocation.deleteMany({ where: { expenseId: id } });
      exp = await tx.expense.update({ where: { id }, data });
    } else {
      exp = await tx.expense.create({ data: { ...data, companyId: ctx.companyId, createdById: ctx.userId } });
    }
    await tx.expenseAllocation.createMany({
      data: rows.map((r) => ({ companyId: ctx.companyId, expenseId: exp.id, projectId: r.projectId, allocationAmount: r.amount.toFixed(2), allocationPercentage: r.percentage?.toString() ?? null })),
    });
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "expense.create", entityType: "Expense", entityId: exp.id, newValues: d });
    return exp;
  });
}

export async function deleteDraftExpense(ctx: Ctx, id: string, db: PrismaClient = prisma) {
  assertCan(ctx, "expense.record");
  return db.$transaction(async (tx) => {
    const ex = await tx.expense.findFirst({ where: { id, companyId: ctx.companyId } });
    if (!ex || !["DRAFT", "REJECTED"].includes(ex.approvalStatus) || ex.expenseNumber) throw new ExpenseRuleError("Only unsubmitted drafts can be deleted");
    await tx.expenseAllocation.deleteMany({ where: { expenseId: id } });
    await tx.expense.delete({ where: { id } });
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "expense.reject", entityType: "Expense", entityId: id, oldValues: { deleted: true } });
  });
}

/** Who must approve this expense (threshold from Settings). */
export async function approverRoleFor(companyId: string, total: string, db: PrismaClient | Prisma.TransactionClient = prisma) {
  const s = await db.companySettings.findUnique({ where: { companyId } });
  return requiredRoleForExpense(total, s?.expenseApprovalThreshold.toString() ?? "10000");
}

export async function submitExpense(ctx: Ctx, id: string, db: PrismaClient = prisma) {
  assertCan(ctx, "expense.record");
  return db.$transaction(async (tx) => {
    const ex = await tx.expense.findFirst({ where: { id, companyId: ctx.companyId } });
    if (!ex) throw new ExpenseRuleError("Expense not found");
    if (!["DRAFT", "REJECTED"].includes(ex.approvalStatus)) throw new ExpenseRuleError("Already submitted");
    await assertPeriodOpen(tx, ctx.companyId, ex.expenseDate);
    const company = await tx.company.findUniqueOrThrow({ where: { id: ctx.companyId } });
    const number = ex.expenseNumber ?? (await nextSequenceNumber(tx, { companyId: ctx.companyId, key: "EXPENSE", date: ex.expenseDate, fyStartMonth: company.financialYearStartMonth }));
    const total = D(ex.amount.toString()).plus(ex.taxAmount.toString()).toFixed(2);
    const requiredRole = await approverRoleFor(ctx.companyId, total, tx);
    await tx.expense.update({ where: { id }, data: { expenseNumber: number, approvalStatus: "PENDING_APPROVAL" } });
    await tx.approval.create({ data: { companyId: ctx.companyId, entityType: "EXPENSE", entityId: id, requestedById: ctx.userId, requiredRole } });
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "expense.create", entityType: "Expense", entityId: id, newValues: { submitted: true, number, requiredRole } });
    return { number, requiredRole };
  });
}

export async function decideExpense(ctx: Ctx, id: string, approve: boolean, comment = "", db: PrismaClient = prisma) {
  assertCan(ctx, "expense.approve");
  if (!approve && !comment.trim()) throw new ValidationError({ comment: "Say why it's rejected" });
  return db.$transaction(async (tx) => {
    const ex = await tx.expense.findFirst({ where: { id, companyId: ctx.companyId } });
    if (!ex || ex.approvalStatus !== "PENDING_APPROVAL") throw new ExpenseRuleError("Nothing to approve");
    const approval = await tx.approval.findFirst({ where: { entityId: id, entityType: "EXPENSE", status: "PENDING" }, orderBy: { createdAt: "desc" } });
    const requiredRole = approval?.requiredRole ?? "FOUNDER";
    const decision = canDecideApproval({ approver: ctx, requestedById: approval?.requestedById ?? ex.createdById, requiredRole });
    if (!decision.allowed) throw new ExpenseRuleError(requiredRole === "FOUNDER" && ctx.role !== "FOUNDER" ? "This amount needs the founder's approval" : decision.reason ?? "Not allowed");
    if (ex.createdById === ctx.userId && ctx.role !== "FOUNDER") throw new ExpenseRuleError("You cannot approve an expense you recorded");
    const now = new Date();
    await tx.expense.update({
      where: { id },
      data: approve ? { approvalStatus: "APPROVED", approvedById: ctx.userId, approvedAt: now } : { approvalStatus: "REJECTED" },
    });
    if (approval) await tx.approval.update({ where: { id: approval.id }, data: { status: approve ? "APPROVED" : "REJECTED", approverId: ctx.userId, comments: comment.trim() || null, decidedAt: now } });
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: approve ? "expense.approve" : "expense.reject", entityType: "Expense", entityId: id, newValues: { comment } });
    if (approve && (decision.selfApproval || ex.createdById === ctx.userId)) {
      await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "approval.selfApproved", entityType: "Expense", entityId: id });
    }
  });
}

export const paySchema = z.object({
  paidOn: dateString,
  financialAccountId: z.string().min(1, "Pick the account it was paid from"),
  paymentMethod: z.enum(["BANK_TRANSFER", "UPI", "CASH", "CHEQUE", "PAYMENT_GATEWAY", "OTHER"]),
  reference: optionalText(80),
});

/** Records the money leaving the bank for an approved expense. */
export async function markExpensePaid(ctx: Ctx, id: string, input: Record<string, unknown>, db: PrismaClient = prisma) {
  assertCan(ctx, "expense.record");
  const d = parse(paySchema, input);
  return withFinancialTx(async (tx) => {
    const ex = await tx.expense.findFirst({ where: { id, companyId: ctx.companyId }, include: { category: true, vendor: true } });
    if (!ex) throw new ExpenseRuleError("Expense not found");
    if (ex.approvalStatus !== "APPROVED") throw new ExpenseRuleError("Only approved expenses can be paid");
    if (ex.paymentStatus === "PAID") throw new ExpenseRuleError("Already paid");
    const account = await tx.financialAccount.findFirst({ where: { id: d.financialAccountId, companyId: ctx.companyId, status: "ACTIVE" } });
    if (!account) throw new ValidationError({ financialAccountId: "Account not found" });
    if (d.paidOn < account.openingDate) throw new ValidationError({ paidOn: "Date is before this account's opening date" });
    await assertPeriodOpen(tx, ctx.companyId, d.paidOn);
    const total = round2(D(ex.amount.toString()).plus(ex.taxAmount.toString()));
    await tx.expense.update({ where: { id }, data: { paymentStatus: "PAID", paidOn: d.paidOn, financialAccountId: account.id, paymentMethod: d.paymentMethod } });
    const t = await tx.transaction.create({
      data: {
        companyId: ctx.companyId, financialAccountId: account.id, transactionType: "EXPENSE_PAYMENT", direction: "OUT", transactionDate: d.paidOn,
        amount: total.toFixed(2), amountBase: total.toFixed(2), reference: d.reference, description: `${ex.expenseNumber} · ${ex.category.name}: ${ex.description}`,
        expenseId: ex.id, counterparty: ex.vendor?.name ?? null, isRestricted: ex.category.isRestricted, createdById: ctx.userId,
      },
    });
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "expense.pay", entityType: "Expense", entityId: id, newValues: { transactionId: t.id, total: total.toFixed(2), paidOn: d.paidOn } });
  }, db);
}

// ---------------------------------------------------------------------------

export async function listExpenses(
  ctx: Ctx,
  opts: { status?: string; q?: string; categoryId?: string; projectId?: string; from?: Date; to?: Date } = {},
  db: PrismaClient = prisma,
) {
  assertCan(ctx, "expense.view");
  const where: Prisma.ExpenseWhereInput = { companyId: ctx.companyId, ...restrictedFilter(ctx) };
  if (opts.status === "draft") where.approvalStatus = { in: ["DRAFT", "REJECTED"] };
  if (opts.status === "pending") where.approvalStatus = "PENDING_APPROVAL";
  if (opts.status === "unpaid") Object.assign(where, { approvalStatus: "APPROVED", paymentStatus: "UNPAID" });
  if (opts.status === "paid") where.paymentStatus = "PAID";
  if (opts.categoryId) where.categoryId = opts.categoryId;
  if (opts.projectId) where.allocations = { some: { projectId: opts.projectId } };
  if (opts.from || opts.to) where.expenseDate = { gte: opts.from, lte: opts.to };
  const q = opts.q?.trim();
  if (q) where.OR = [{ description: { contains: q, mode: "insensitive" } }, { expenseNumber: { contains: q, mode: "insensitive" } }, { vendor: { name: { contains: q, mode: "insensitive" } } }, { billNumber: { contains: q, mode: "insensitive" } }];
  const rows = await db.expense.findMany({
    where,
    include: { category: { select: { name: true, isRestricted: true } }, vendor: { select: { name: true } }, allocations: { include: { project: { select: { projectName: true } } } } },
    orderBy: [{ expenseDate: "desc" }, { createdAt: "desc" }],
    take: 500,
  });
  const approved = rows.filter((r) => r.approvalStatus === "APPROVED");
  return {
    rows,
    totals: {
      approved: sum(approved.map((r) => r.amount.toString())),
      unpaid: sum(approved.filter((r) => r.paymentStatus === "UNPAID").map((r) => D(r.amount.toString()).plus(r.taxAmount.toString()))),
      pending: sum(rows.filter((r) => r.approvalStatus === "PENDING_APPROVAL").map((r) => r.amount.toString())),
      gst: sum(approved.map((r) => r.taxAmount.toString())),
    },
  };
}

export async function getExpense(ctx: Ctx, id: string, db: PrismaClient = prisma) {
  assertCan(ctx, "expense.view");
  const ex = await db.expense.findFirst({
    where: { id, companyId: ctx.companyId, ...restrictedFilter(ctx) },
    include: {
      category: true, vendor: true,
      allocations: { include: { project: { select: { id: true, projectName: true } } } },
      transactions: { orderBy: { createdAt: "asc" }, include: { financialAccount: { select: { accountName: true } } } },
    },
  });
  if (!ex) return null;
  const [approvals, people, documents] = await Promise.all([
    db.approval.findMany({ where: { entityId: id, entityType: "EXPENSE" }, orderBy: { createdAt: "desc" } }),
    db.companyUser.findMany({ where: { companyId: ctx.companyId }, include: { user: { select: { name: true } } } }),
    db.document.findMany({ where: { companyId: ctx.companyId, relatedEntityType: "Expense", relatedEntityId: id }, orderBy: { createdAt: "asc" } }),
  ]);
  return { expense: ex, approvals, documents, names: Object.fromEntries(people.map((p) => [p.userId, p.user.name])) };
}
