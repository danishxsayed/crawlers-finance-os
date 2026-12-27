/**
 * Money accounts and transactions (PRD §10, Phase 4).
 *
 * - Balances are never typed in: opening balance + posted IN − OUT.
 * - Client payments and expense payments create their own transactions
 *   (Payments / Expenses modules). This module records everything else:
 *   transfers between our accounts, founder withdrawals, owner contributions,
 *   loans, refunds to clients, other income / expense.
 * - Transfers, withdrawals, contributions and loans are NOT revenue or expense.
 * - Posted transactions are never edited or deleted; the founder can reverse one.
 */
import type { Prisma, PrismaClient, TransactionType } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { prisma, withFinancialTx, type Tx } from "@/lib/db/prisma";
import { BusinessError } from "@/lib/errors";
import { assertCan, can, type Actor } from "@/lib/permissions";
import { D, round2, sum } from "@/lib/financial/money";
import { dateString, money, optionalText, parse, ValidationError } from "@/lib/validation/common";
import { writeAudit } from "@/modules/audit/audit";
import { assertPeriodOpen } from "@/modules/periods/periods";

type Ctx = Actor & { companyId: string };

export class TransactionRuleError extends BusinessError {}

export const TX_LABEL: Record<TransactionType, string> = {
  CLIENT_PAYMENT: "Client payment",
  EXPENSE_PAYMENT: "Expense payment",
  REFUND: "Refund to client",
  FOUNDER_WITHDRAWAL: "Founder withdrawal",
  OWNER_CONTRIBUTION: "Owner contribution",
  LOAN_RECEIVED: "Loan received",
  LOAN_REPAYMENT: "Loan repayment",
  BANK_TRANSFER: "Transfer",
  OTHER_INCOME: "Other income",
  OTHER_EXPENSE: "Other expense",
};

/** Transactions people record by hand here, and which way the money moves. */
export const MANUAL_TYPES: Record<string, "IN" | "OUT"> = {
  OWNER_CONTRIBUTION: "IN",
  LOAN_RECEIVED: "IN",
  OTHER_INCOME: "IN",
  FOUNDER_WITHDRAWAL: "OUT",
  LOAN_REPAYMENT: "OUT",
  REFUND: "OUT",
  OTHER_EXPENSE: "OUT",
};

export function txRestrictedFilter(ctx: Ctx): Prisma.TransactionWhereInput {
  return can(ctx, "restricted.view") ? {} : { isRestricted: false };
}

// ---------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------

const accountSchema = z.object({
  accountName: z.string().trim().min(2, "Name the account").max(80),
  accountType: z.enum(["CURRENT", "SAVINGS", "CASH", "PAYMENT_GATEWAY", "OTHER"]),
  openingBalance: money({ allowZero: true, allowNegative: true }),
  openingDate: dateString,
  notes: optionalText(200),
});

export async function saveAccount(ctx: Ctx, input: Record<string, unknown>, id?: string, db: PrismaClient = prisma) {
  assertCan(ctx, "settings.manage");
  const d = parse(accountSchema, input);
  if (d.notes && /\d{9,}/.test(d.notes)) throw new ValidationError({ notes: "Don't store full account numbers — the last 4 digits are enough" });
  return db.$transaction(async (tx) => {
    if (id) {
      const before = await tx.financialAccount.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!before) throw new TransactionRuleError("Account not found");
      const earliest = await tx.transaction.findFirst({ where: { financialAccountId: id }, orderBy: { transactionDate: "asc" } });
      if (earliest && earliest.transactionDate < d.openingDate) throw new ValidationError({ openingDate: "There are transactions before this date" });
      const a = await tx.financialAccount.update({ where: { id }, data: d });
      await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "settings.update", entityType: "FinancialAccount", entityId: id, oldValues: before, newValues: d });
      return a;
    }
    const dup = await tx.financialAccount.findFirst({ where: { companyId: ctx.companyId, accountName: d.accountName } });
    if (dup) throw new ValidationError({ accountName: "An account with this name exists" });
    const a = await tx.financialAccount.create({ data: { ...d, companyId: ctx.companyId } });
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "settings.update", entityType: "FinancialAccount", entityId: a.id, newValues: d });
    return a;
  });
}

export async function setAccountArchived(ctx: Ctx, id: string, archived: boolean, db: PrismaClient = prisma) {
  assertCan(ctx, "settings.manage");
  const a = await db.financialAccount.findFirst({ where: { id, companyId: ctx.companyId } });
  if (!a) throw new TransactionRuleError("Account not found");
  if (archived) {
    const [bal] = await accountBalances(ctx.companyId, new Date(), db, [id]);
    if (bal && !bal.balance.isZero()) throw new TransactionRuleError("Move the balance out before archiving this account");
  }
  await db.financialAccount.update({ where: { id }, data: { status: archived ? "ARCHIVED" : "ACTIVE" } });
}

/** Balance of each account on a date (all posted transactions, restricted ones included — balances are real money). */
export async function accountBalances(companyId: string, asOf = new Date(), db: PrismaClient | Tx = prisma, ids?: string[]) {
  const accounts = await db.financialAccount.findMany({ where: { companyId, ...(ids ? { id: { in: ids } } : {}) }, orderBy: { createdAt: "asc" } });
  const grouped = await db.transaction.groupBy({
    by: ["financialAccountId", "direction"],
    where: { companyId, status: "POSTED", transactionDate: { lte: asOf }, ...(ids ? { financialAccountId: { in: ids } } : {}) },
    _sum: { amountBase: true },
  });
  return accounts.map((a) => {
    const inn = D(grouped.find((g) => g.financialAccountId === a.id && g.direction === "IN")?._sum.amountBase?.toString());
    const out = D(grouped.find((g) => g.financialAccountId === a.id && g.direction === "OUT")?._sum.amountBase?.toString());
    return { ...a, moneyIn: inn, moneyOut: out, balance: round2(D(a.openingBalance.toString()).plus(inn).minus(out)) };
  });
}

// ---------------------------------------------------------------------------
// Recording
// ---------------------------------------------------------------------------

const txSchema = z.object({
  transactionType: z.enum(["OWNER_CONTRIBUTION", "LOAN_RECEIVED", "OTHER_INCOME", "FOUNDER_WITHDRAWAL", "LOAN_REPAYMENT", "REFUND", "OTHER_EXPENSE"]),
  financialAccountId: z.string().min(1, "Pick the account"),
  transactionDate: dateString,
  amount: money(),
  description: z.string().trim().min(3, "Describe it").max(300),
  counterparty: optionalText(120),
  reference: optionalText(80),
  clientId: optionalText(40),
  /** For refunds of client credit: the payment whose unapplied money is returned. */
  paymentId: optionalText(40),
});

async function loadAccount(tx: Tx, ctx: Ctx, id: string, date: Date, field = "financialAccountId") {
  const a = await tx.financialAccount.findFirst({ where: { id, companyId: ctx.companyId, status: "ACTIVE" } });
  if (!a) throw new ValidationError({ [field]: "Account not found" });
  if (date < a.openingDate) throw new ValidationError({ transactionDate: `${a.accountName} starts on ${a.openingDate.toISOString().slice(0, 10)}` });
  return a;
}

export async function recordTransaction(ctx: Ctx, input: Record<string, unknown>, db: PrismaClient = prisma) {
  assertCan(ctx, "transaction.record");
  const d = parse(txSchema, input);
  if (d.transactionType === "FOUNDER_WITHDRAWAL" && !can(ctx, "restricted.view")) throw new TransactionRuleError("You can't record founder withdrawals");
  if (d.transactionType === "REFUND" && !d.clientId) throw new ValidationError({ clientId: "Pick the client being refunded" });
  return withFinancialTx(async (tx) => {
    const account = await loadAccount(tx, ctx, d.financialAccountId, d.transactionDate);
    await assertPeriodOpen(tx, ctx.companyId, d.transactionDate);
    if (d.clientId) {
      const c = await tx.client.findFirst({ where: { id: d.clientId, companyId: ctx.companyId } });
      if (!c) throw new ValidationError({ clientId: "Client not found" });
    }
    if (d.paymentId) {
      const p = await tx.payment.findFirst({ where: { id: d.paymentId, companyId: ctx.companyId, clientId: d.clientId ?? undefined, status: "POSTED" } });
      if (!p) throw new ValidationError({ paymentId: "Payment not found for this client" });
      if (D(d.amount).gt(p.unallocatedAmount.toString())) throw new ValidationError({ amount: `Only ₹${p.unallocatedAmount.toString()} of that payment is unapplied credit` });
      await tx.payment.update({ where: { id: p.id }, data: { unallocatedAmount: D(p.unallocatedAmount.toString()).minus(d.amount).toFixed(2) } });
    }
    const t = await tx.transaction.create({
      data: {
        companyId: ctx.companyId, financialAccountId: account.id, transactionType: d.transactionType, direction: MANUAL_TYPES[d.transactionType],
        transactionDate: d.transactionDate, amount: d.amount, amountBase: d.amount, reference: d.reference, description: d.description,
        counterparty: d.counterparty, clientId: d.clientId, paymentId: d.paymentId, isRestricted: d.transactionType === "FOUNDER_WITHDRAWAL", createdById: ctx.userId,
      },
    });
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "transaction.post", entityType: "Transaction", entityId: t.id, newValues: d });
    return t;
  }, db);
}

const transferSchema = z.object({
  fromAccountId: z.string().min(1, "Pick the account money leaves"),
  toAccountId: z.string().min(1, "Pick the account money goes to"),
  transactionDate: dateString,
  amount: money(),
  reference: optionalText(80),
  description: optionalText(300),
}).refine((d) => d.fromAccountId !== d.toAccountId, { path: ["toAccountId"], message: "Pick two different accounts" });

/** Moves money between our own accounts: two legs, one transfer id. Not income, not expense. */
export async function transferBetweenAccounts(ctx: Ctx, input: Record<string, unknown>, db: PrismaClient = prisma) {
  assertCan(ctx, "transaction.record");
  const d = parse(transferSchema, input);
  return withFinancialTx(async (tx) => {
    const from = await loadAccount(tx, ctx, d.fromAccountId, d.transactionDate, "fromAccountId");
    const to = await loadAccount(tx, ctx, d.toAccountId, d.transactionDate, "toAccountId");
    await assertPeriodOpen(tx, ctx.companyId, d.transactionDate);
    const group = randomUUID();
    const base = { companyId: ctx.companyId, transactionType: "BANK_TRANSFER" as const, transactionDate: d.transactionDate, amount: d.amount, amountBase: d.amount, reference: d.reference, transferGroupId: group, createdById: ctx.userId };
    await tx.transaction.create({ data: { ...base, financialAccountId: from.id, direction: "OUT", description: d.description ?? `Transfer to ${to.accountName}`, counterparty: to.accountName } });
    await tx.transaction.create({ data: { ...base, financialAccountId: to.id, direction: "IN", description: d.description ?? `Transfer from ${from.accountName}`, counterparty: from.accountName } });
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "transaction.post", entityType: "Transfer", entityId: group, newValues: d });
    return group;
  }, db);
}

/**
 * Founder reverses a hand-recorded transaction (or both legs of a transfer).
 * Client payments are voided from the payment; expense payments can't be reversed here.
 */
export async function reverseTransaction(ctx: Ctx, id: string, reason: string, db: PrismaClient = prisma, now = new Date()) {
  assertCan(ctx, "period.reopen"); // founder only
  if (!reason.trim()) throw new ValidationError({ reason: "Give a reason" });
  return withFinancialTx(async (tx) => {
    const t = await tx.transaction.findFirst({ where: { id, companyId: ctx.companyId } });
    if (!t || t.status !== "POSTED") throw new TransactionRuleError("Transaction not found");
    if (t.transactionType === "CLIENT_PAYMENT") throw new TransactionRuleError("Void the client payment from its payment page instead");
    if (t.transactionType === "EXPENSE_PAYMENT") throw new TransactionRuleError("Expense payments can't be reversed here");
    if (t.reversalOfId) throw new TransactionRuleError("This is already a reversal");
    const already = await tx.transaction.findFirst({ where: { reversalOfId: t.id } });
    if (already) throw new TransactionRuleError("Already reversed");
    const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    await assertPeriodOpen(tx, ctx.companyId, day);
    const legs = t.transferGroupId ? await tx.transaction.findMany({ where: { transferGroupId: t.transferGroupId, reversalOfId: null } }) : [t];
    for (const leg of legs) {
      await tx.transaction.create({
        data: {
          companyId: ctx.companyId, financialAccountId: leg.financialAccountId, transactionType: leg.transactionType, direction: leg.direction === "IN" ? "OUT" : "IN",
          transactionDate: day, amount: leg.amount, amountBase: leg.amountBase, reference: leg.reference, description: `Reversal: ${leg.description} — ${reason.trim()}`,
          clientId: leg.clientId, counterparty: leg.counterparty, isRestricted: leg.isRestricted, reversalOfId: leg.id, createdById: ctx.userId,
          transferGroupId: leg.transferGroupId ? `${leg.transferGroupId}-rev` : null,
        },
      });
    }
    if (t.transactionType === "REFUND" && t.paymentId) {
      const p = await tx.payment.findUniqueOrThrow({ where: { id: t.paymentId } });
      await tx.payment.update({ where: { id: p.id }, data: { unallocatedAmount: D(p.unallocatedAmount.toString()).plus(t.amount.toString()).toFixed(2) } });
    }
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "transaction.reverse", entityType: "Transaction", entityId: t.id, newValues: { reason } });
  }, db);
}

export async function listTransactions(
  ctx: Ctx,
  opts: { accountId?: string; type?: string; from?: Date; to?: Date; q?: string } = {},
  db: PrismaClient = prisma,
) {
  assertCan(ctx, "transaction.view");
  const where: Prisma.TransactionWhereInput = { companyId: ctx.companyId, ...txRestrictedFilter(ctx) };
  if (opts.accountId) where.financialAccountId = opts.accountId;
  if (opts.type && opts.type in TX_LABEL) where.transactionType = opts.type as TransactionType;
  if (opts.from || opts.to) where.transactionDate = { gte: opts.from, lte: opts.to };
  const q = opts.q?.trim();
  if (q) where.OR = [{ description: { contains: q, mode: "insensitive" } }, { reference: { contains: q, mode: "insensitive" } }, { counterparty: { contains: q, mode: "insensitive" } }];
  const rows = await db.transaction.findMany({
    where,
    include: { financialAccount: { select: { accountName: true } } },
    orderBy: [{ transactionDate: "desc" }, { createdAt: "desc" }],
    take: 1000,
  });
  const reversed = new Set(rows.filter((r) => r.reversalOfId).map((r) => r.reversalOfId));
  return {
    rows: rows.map((r) => ({ ...r, isReversed: reversed.has(r.id) })),
    totals: {
      in: sum(rows.filter((r) => r.direction === "IN" && r.transactionType !== "BANK_TRANSFER").map((r) => r.amountBase.toString())),
      out: sum(rows.filter((r) => r.direction === "OUT" && r.transactionType !== "BANK_TRANSFER").map((r) => r.amountBase.toString())),
    },
  };
}

/** Clients with unapplied credit (for refunds). */
export async function refundableCredits(ctx: Ctx, db: PrismaClient = prisma) {
  return db.payment.findMany({
    where: { companyId: ctx.companyId, status: "POSTED", unallocatedAmount: { gt: 0 } },
    select: { id: true, receiptNumber: true, unallocatedAmount: true, clientId: true, client: { select: { clientName: true } } },
    orderBy: { paymentDate: "desc" },
  });
}
