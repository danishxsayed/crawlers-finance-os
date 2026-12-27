/**
 * Client payments (PRD §8, Phase 3).
 *
 *  - A payment is recorded on its own, then allocated to one or more invoices.
 *  - TDS: amount_received (bank) + tds_amount = gross_amount, which settles invoices.
 *  - Money not allocated stays as customer credit and can be allocated later.
 *  - Posted payments are never edited or deleted. A mistake is VOIDed (founder):
 *    the money transaction is reversed and the invoices go back to unpaid.
 */
import type { PaymentMethod, Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { prisma, withFinancialTx, type Tx } from "@/lib/db/prisma";
import { BusinessError } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/permissions";
import { D, round2, sum } from "@/lib/financial/money";
import { grossPayment, validateAllocations, type AllocationRequest } from "@/lib/financial/allocation";
import { dateString, optionalText, parse, ValidationError } from "@/lib/validation/common";
import { writeAudit } from "@/modules/audit/audit";
import { earnPaidAdvancesFor, reverseAdvancesFor } from "@/modules/projects/advance.service";
import { assertPeriodOpen } from "@/modules/periods/periods";
import { nextSequenceNumber } from "@/modules/invoices/numbering.service";
import { recomputeInvoice, RECEIVABLE_TYPES } from "@/modules/invoices/invoice.service";

type Ctx = Actor & { companyId: string };

export class PaymentRuleError extends BusinessError {}

export const METHODS: { value: PaymentMethod; label: string }[] = [
  { value: "BANK_TRANSFER", label: "Bank transfer (NEFT/RTGS/IMPS)" },
  { value: "UPI", label: "UPI" },
  { value: "CHEQUE", label: "Cheque" },
  { value: "CASH", label: "Cash" },
  { value: "PAYMENT_GATEWAY", label: "Payment gateway" },
  { value: "OTHER", label: "Other" },
];

const amt = z
  .preprocess((v) => (v == null ? "" : v), z.string())
  .transform((s) => s.trim().replace(/[,₹\s]/g, "") || "0")
  .refine((s) => /^\d{1,14}(\.\d{1,2})?$/.test(s), "Enter an amount like 100000");

export const paymentSchema = z.object({
  clientId: z.string().min(1, "Pick a client"),
  paymentDate: dateString,
  amountReceived: amt,
  tdsAmount: amt,
  paymentMethod: z.enum(["BANK_TRANSFER", "UPI", "CASH", "CHEQUE", "PAYMENT_GATEWAY", "OTHER"]),
  transactionRef: optionalText(80),
  financialAccountId: z.string().min(1, "Pick the account the money went into"),
  notes: optionalText(1000),
  allocations: z.array(z.object({ invoiceId: z.string(), amount: amt })).default([]),
}).superRefine((d, ctx) => {
  if (D(d.amountReceived).plus(d.tdsAmount).lte(0)) ctx.addIssue({ code: "custom", path: ["amountReceived"], message: "Enter the amount received" });
  if (d.paymentMethod !== "CASH" && !d.transactionRef) ctx.addIssue({ code: "custom", path: ["transactionRef"], message: "Enter the UTR / UPI / cheque reference (stops duplicates)" });
  if (d.paymentDate > new Date(Date.now() + 86_400_000)) ctx.addIssue({ code: "custom", path: ["paymentDate"], message: "Payment date is in the future" });
});

/** Open invoices (and debit notes) of a client that can take money, oldest first. */
export async function openInvoicesForClient(ctx: Ctx, clientId: string, db: PrismaClient | Tx = prisma) {
  return db.invoice.findMany({
    where: { companyId: ctx.companyId, clientId, documentType: { in: RECEIVABLE_TYPES }, status: { in: ["ISSUED", "PARTIALLY_PAID", "OVERDUE"] }, balanceDue: { gt: 0 } },
    select: { id: true, invoiceNumber: true, invoiceDate: true, dueDate: true, balanceDue: true, totalAmount: true, status: true, project: { select: { projectName: true } } },
    orderBy: [{ invoiceDate: "asc" }, { createdAt: "asc" }],
  });
}

async function applyAllocations(tx: Tx, ctx: Ctx, payment: { id: string; clientId: string; available: string }, requests: AllocationRequest[]) {
  const reqs = requests.filter((r) => D(r.amount).gt(0));
  if (reqs.length === 0) return { unallocated: D(payment.available), invoiceIds: [] as string[] };
  assertCan(ctx, "payment.allocate");
  const open = await openInvoicesForClient(ctx, payment.clientId, tx);
  const { unallocated } = validateAllocations({
    paymentAvailable: payment.available,
    invoices: open.map((i) => ({ id: i.id, invoiceNumber: i.invoiceNumber ?? "", invoiceDate: i.invoiceDate, balanceDue: i.balanceDue.toString() })),
    requests: reqs,
  });
  for (const r of reqs) {
    await tx.paymentAllocation.create({ data: { companyId: ctx.companyId, paymentId: payment.id, invoiceId: r.invoiceId, allocatedAmount: round2(r.amount).toFixed(2), createdById: ctx.userId } });
    await recomputeInvoice(tx, r.invoiceId);
  }
  return { unallocated, invoiceIds: reqs.map((r) => r.invoiceId) };
}

export async function recordPayment(ctx: Ctx, input: Record<string, unknown>, db: PrismaClient = prisma) {
  assertCan(ctx, "payment.record");
  const d = parse(paymentSchema, input);
  const gross = grossPayment(d.amountReceived, d.tdsAmount);
  try {
    return await withFinancialTx(async (tx) => {
      const client = await tx.client.findFirst({ where: { id: d.clientId, companyId: ctx.companyId } });
      if (!client) throw new ValidationError({ clientId: "Client not found" });
      const account = await tx.financialAccount.findFirst({ where: { id: d.financialAccountId, companyId: ctx.companyId, status: "ACTIVE" } });
      if (!account) throw new ValidationError({ financialAccountId: "Account not found" });
      await assertPeriodOpen(tx, ctx.companyId, d.paymentDate);
      const company = await tx.company.findUniqueOrThrow({ where: { id: ctx.companyId } });
      const receiptNumber = await nextSequenceNumber(tx, { companyId: ctx.companyId, key: "RECEIPT", date: d.paymentDate, fyStartMonth: company.financialYearStartMonth });

      const payment = await tx.payment.create({
        data: {
          companyId: ctx.companyId, clientId: client.id, receiptNumber, paymentDate: d.paymentDate,
          amountReceived: d.amountReceived, tdsAmount: d.tdsAmount, grossAmount: gross.toFixed(2), currency: "INR", exchangeRate: "1",
          amountReceivedBase: d.amountReceived, paymentMethod: d.paymentMethod, transactionRef: d.transactionRef,
          financialAccountId: account.id, unallocatedAmount: gross.toFixed(2), notes: d.notes, createdById: ctx.userId,
        },
      });
      const { unallocated, invoiceIds } = await applyAllocations(tx, ctx, { id: payment.id, clientId: client.id, available: gross.toFixed(2) }, d.allocations);
      await earnPaidAdvancesFor(tx, ctx, invoiceIds, d.paymentDate);
      // Tag the project when all money went to one project's invoices.
      const projects = invoiceIds.length
        ? [...new Set((await tx.invoice.findMany({ where: { id: { in: invoiceIds } }, select: { projectId: true } })).map((i) => i.projectId))]
        : [];
      await tx.payment.update({
        where: { id: payment.id },
        data: { unallocatedAmount: unallocated.toFixed(2), projectId: projects.length === 1 ? projects[0] : null },
      });
      if (D(d.amountReceived).gt(0)) {
        await tx.transaction.create({
          data: {
            companyId: ctx.companyId, financialAccountId: account.id, transactionType: "CLIENT_PAYMENT", direction: "IN",
            transactionDate: d.paymentDate, amount: d.amountReceived, amountBase: d.amountReceived, reference: d.transactionRef,
            description: `Payment from ${client.clientName} (${receiptNumber})`, paymentId: payment.id, clientId: client.id,
            projectId: projects.length === 1 ? projects[0] : null, createdById: ctx.userId,
          },
        });
      }
      await writeAudit(tx, {
        companyId: ctx.companyId, userId: ctx.userId, action: "payment.create", entityType: "Payment", entityId: payment.id,
        newValues: { receiptNumber, received: d.amountReceived, tds: d.tdsAmount, allocations: d.allocations },
      });
      return { ...payment, unallocatedAmount: unallocated };
    }, db);
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") {
      throw new ValidationError({ transactionRef: "A payment with this reference is already recorded in this account" });
    }
    throw e;
  }
}

/** Use customer credit (unallocated money) on invoices. */
export async function allocateCredit(ctx: Ctx, paymentId: string, allocations: AllocationRequest[], db: PrismaClient = prisma) {
  assertCan(ctx, "payment.allocate");
  return withFinancialTx(async (tx) => {
    const p = await tx.payment.findFirst({ where: { id: paymentId, companyId: ctx.companyId } });
    if (!p || p.status !== "POSTED") throw new PaymentRuleError("Payment not found");
    if (D(p.unallocatedAmount.toString()).lte(0)) throw new PaymentRuleError("This payment is fully allocated");
    const { unallocated, invoiceIds } = await applyAllocations(tx, ctx, { id: p.id, clientId: p.clientId, available: p.unallocatedAmount.toString() }, allocations);
    const now = new Date();
    await earnPaidAdvancesFor(tx, ctx, invoiceIds, new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())));
    await tx.payment.update({ where: { id: p.id }, data: { unallocatedAmount: unallocated.toFixed(2) } });
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "payment.allocate", entityType: "Payment", entityId: p.id, newValues: { allocations } });
  }, db);
}

/** Founder only. Reverses the bank entry and re-opens the invoices. */
export async function voidPayment(ctx: Ctx, paymentId: string, reason: string, db: PrismaClient = prisma, now = new Date()) {
  assertCan(ctx, "payment.void");
  if (!reason.trim()) throw new ValidationError({ reason: "Give a reason" });
  return withFinancialTx(async (tx) => {
    const p = await tx.payment.findFirst({ where: { id: paymentId, companyId: ctx.companyId }, include: { allocations: true, transactions: true } });
    if (!p) throw new PaymentRuleError("Payment not found");
    if (p.status === "VOID") throw new PaymentRuleError("Already void");
    const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    await assertPeriodOpen(tx, ctx.companyId, day);
    await tx.payment.update({ where: { id: p.id }, data: {
        status: "VOID", voidedById: ctx.userId, voidedAt: now, voidReason: reason.trim(), unallocatedAmount: "0",
        // Free the UTR so the corrected payment can be recorded with the same reference.
        transactionRef: p.transactionRef ? `${p.transactionRef} [void ${p.receiptNumber}]`.slice(0, 120) : null,
      } });
    for (const t of p.transactions.filter((x) => x.status === "POSTED" && !x.reversalOfId)) {
      await tx.transaction.create({
        data: {
          companyId: ctx.companyId, financialAccountId: t.financialAccountId, transactionType: t.transactionType, direction: t.direction === "IN" ? "OUT" : "IN",
          transactionDate: day, amount: t.amount, amountBase: t.amountBase, reference: t.reference, description: `Reversal: ${t.description} — ${reason.trim()}`,
          paymentId: p.id, clientId: t.clientId, projectId: t.projectId, reversalOfId: t.id, createdById: ctx.userId,
        },
      });
    }
    for (const invoiceId of new Set(p.allocations.map((a) => a.invoiceId))) await recomputeInvoice(tx, invoiceId);
    await reverseAdvancesFor(tx, ctx, [...new Set(p.allocations.map((a) => a.invoiceId))], day);
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "payment.void", entityType: "Payment", entityId: p.id, newValues: { reason } });
  }, db);
}

export async function listPayments(ctx: Ctx, opts: { q?: string; clientId?: string } = {}, db: PrismaClient = prisma) {
  assertCan(ctx, "payment.view");
  const q = opts.q?.trim();
  const where: Prisma.PaymentWhereInput = { companyId: ctx.companyId };
  if (opts.clientId) where.clientId = opts.clientId;
  if (q) where.OR = [{ receiptNumber: { contains: q, mode: "insensitive" } }, { transactionRef: { contains: q, mode: "insensitive" } }, { client: { clientName: { contains: q, mode: "insensitive" } } }];
  const rows = await db.payment.findMany({ where, include: { client: { select: { clientName: true } } }, orderBy: [{ paymentDate: "desc" }, { createdAt: "desc" }], take: 500 });
  const posted = rows.filter((r) => r.status === "POSTED");
  return {
    rows,
    totals: {
      received: sum(posted.map((r) => r.amountReceived.toString())),
      tds: sum(posted.map((r) => r.tdsAmount.toString())),
      unallocated: sum(posted.map((r) => r.unallocatedAmount.toString())),
    },
  };
}

export async function getPayment(ctx: Ctx, id: string, db: PrismaClient = prisma) {
  assertCan(ctx, "payment.view");
  const p = await db.payment.findFirst({
    where: { id, companyId: ctx.companyId },
    include: {
      client: true,
      financialAccount: true,
      allocations: { include: { invoice: { select: { id: true, invoiceNumber: true, totalAmount: true, balanceDue: true, documentType: true } } } },
    },
  });
  if (!p) return null;
  const users = await db.user.findMany({ where: { id: { in: [p.createdById, p.voidedById].filter((x): x is string => !!x) } }, select: { id: true, name: true } });
  return { payment: p, names: Object.fromEntries(users.map((u) => [u.id, u.name])) };
}
