/**
 * Invoices, proforma invoices, credit notes and debit notes (PRD §7, Phase 3).
 *
 *   DRAFT ──submit──▶ PENDING_APPROVAL ──approve & issue──▶ ISSUED ─▶ PARTIALLY_PAID ─▶ PAID
 *     ▲                     │ reject                              └▶ OVERDUE (past due date)
 *     └─────────────────────┘                                     └▶ CANCELLED (only if nothing paid/credited)
 *
 * - The number (CT/INV/2026-27/0001) is given at the moment of issue, atomically, and never reused.
 * - Issued invoices are never edited. Corrections: credit note (reduce) or debit note (increase).
 * - Proforma invoices are quotes: own numbering (CT/PI/...), no GST, never owed. Convert → tax invoice draft.
 */
import type { DocumentType, Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { prisma, withFinancialTx, type Tx } from "@/lib/db/prisma";
import { BusinessError } from "@/lib/errors";
import { assertCan, canDecideApproval, type Actor } from "@/lib/permissions";
import { D, round2, sum, toBase, type Decimal } from "@/lib/financial/money";
import { calculateInvoice, determineTaxType, type TaxType } from "@/lib/financial/gst";
import { agingBucket, daysOverdue, invoiceSettlement, type AgingBucket } from "@/lib/financial/allocation";
import { dateString, optionalDate, optionalText, parse, ValidationError } from "@/lib/validation/common";
import { formatMoney } from "@/lib/financial/money";
import { writeAudit } from "@/modules/audit/audit";
import { assertPeriodOpen } from "@/modules/periods/periods";
import { nextDocumentNumber } from "./numbering.service";

type Ctx = Actor & { companyId: string };

export class InvoiceRuleError extends BusinessError {}

/** Documents that clients owe money on. */
export const RECEIVABLE_TYPES: DocumentType[] = ["TAX_INVOICE", "ADVANCE_INVOICE", "FINAL_INVOICE", "DEBIT_NOTE"];
const OPEN_STATUSES = ["ISSUED", "PARTIALLY_PAID", "OVERDUE"] as const;

export const DOC_LABEL: Record<DocumentType, string> = {
  TAX_INVOICE: "Tax Invoice",
  ADVANCE_INVOICE: "Advance Invoice",
  FINAL_INVOICE: "Final Invoice",
  PROFORMA_INVOICE: "Proforma Invoice",
  CREDIT_NOTE: "Credit Note",
  DEBIT_NOTE: "Debit Note",
};

const qty = z
  .preprocess((v) => (v == null ? "1" : v), z.string())
  .transform((s) => s.trim())
  .transform((s) => s.replace(/,/g, ""))
  .refine((s) => /^\d{1,9}(\.\d{1,3})?$/.test(s) && D(s).gt(0), "Quantity must be more than zero");
const amount = (allowZero = true) =>
  z
    .preprocess((v) => (v == null ? "" : v), z.string())
    .transform((s) => s.trim())
    .transform((s) => s.replace(/[,₹\s]/g, "") || "0")
    .refine((s) => /^\d{1,14}(\.\d{1,2})?$/.test(s), "Enter an amount like 150000")
    .refine((s) => allowZero || D(s).gt(0), "Amount must be more than zero");

const lineSchema = z.object({
  description: z.string().trim().min(2, "Describe the line").max(500),
  sacCode: optionalText(8),
  quantity: qty,
  unitPrice: amount(false),
  discountAmount: amount(true),
  gstRate: z.enum(["0", "5", "12", "18", "28"]),
  milestoneId: optionalText(40),
});

export const invoiceSchema = z
  .object({
    documentType: z.enum(["TAX_INVOICE", "ADVANCE_INVOICE", "FINAL_INVOICE", "PROFORMA_INVOICE", "DEBIT_NOTE"]),
    clientId: z.string().min(1, "Pick a client"),
    projectId: optionalText(40),
    originalInvoiceId: optionalText(40),
    invoiceDate: dateString,
    dueDate: optionalDate,
    notes: optionalText(2000),
    lines: z.array(lineSchema).min(1, "Add at least one line").max(50),
  })
  .superRefine((d, ctx) => {
    if (d.dueDate && d.dueDate < d.invoiceDate) ctx.addIssue({ code: "custom", path: ["dueDate"], message: "Due date is before the invoice date" });
    if (d.documentType === "DEBIT_NOTE" && !d.originalInvoiceId) ctx.addIssue({ code: "custom", path: ["originalInvoiceId"], message: "Pick the invoice this debit note adds to" });
  });

// ---------------------------------------------------------------------------
// Settlement: the single place where an invoice's balance and status are set.
// ---------------------------------------------------------------------------

export async function recomputeInvoice(tx: Tx, invoiceId: string, today = new Date()) {
  const inv = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
  if (!RECEIVABLE_TYPES.includes(inv.documentType) || !(OPEN_STATUSES as readonly string[]).concat("PAID").includes(inv.status)) return inv;
  const [paid, credited] = await Promise.all([
    tx.paymentAllocation.aggregate({ where: { invoiceId, payment: { status: "POSTED" } }, _sum: { allocatedAmount: true } }),
    tx.invoice.aggregate({ where: { originalInvoiceId: invoiceId, documentType: "CREDIT_NOTE", status: "ISSUED" }, _sum: { totalAmount: true } }),
  ]);
  const amountPaid = D(paid._sum.allocatedAmount?.toString());
  const amountCredited = D(credited._sum.totalAmount?.toString());
  const s = invoiceSettlement({ totalAmount: inv.totalAmount.toString(), amountPaid, amountCredited, dueDate: inv.dueDate, today });
  return tx.invoice.update({
    where: { id: invoiceId },
    data: { amountPaid: amountPaid.toFixed(2), amountCredited: amountCredited.toFixed(2), balanceDue: s.balanceDue.toFixed(2), status: s.status },
  });
}

/** Flags invoices that went past their due date since the last look (cheap, idempotent). */
export async function refreshOverdue(companyId: string, today = new Date(), db: PrismaClient = prisma) {
  const day = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  await db.invoice.updateMany({
    where: { companyId, status: { in: ["ISSUED", "PARTIALLY_PAID"] }, dueDate: { lt: day }, balanceDue: { gt: 0 } },
    data: { status: "OVERDUE" },
  });
}

// ---------------------------------------------------------------------------
// Drafts
// ---------------------------------------------------------------------------

async function loadContext(tx: Prisma.TransactionClient, ctx: Ctx, d: z.output<typeof invoiceSchema>) {
  const company = await tx.company.findUniqueOrThrow({ where: { id: ctx.companyId } });
  const client = await tx.client.findFirst({ where: { id: d.clientId, companyId: ctx.companyId } });
  if (!client) throw new ValidationError({ clientId: "Client not found" });
  if (d.projectId) {
    const project = await tx.project.findFirst({ where: { id: d.projectId, companyId: ctx.companyId } });
    if (!project) throw new ValidationError({ projectId: "Project not found" });
    if (project.clientId !== client.id) throw new ValidationError({ projectId: "This project belongs to a different client" });
    if (project.status === "DRAFT" || project.status === "CANCELLED") {
      throw new ValidationError({ projectId: `Project is ${project.status.toLowerCase()} — activate it before invoicing` });
    }
  }
  if (d.originalInvoiceId) {
    const orig = await tx.invoice.findFirst({ where: { id: d.originalInvoiceId, companyId: ctx.companyId } });
    if (!orig || orig.clientId !== client.id || !orig.invoiceNumber || !RECEIVABLE_TYPES.includes(orig.documentType) || orig.status === "CANCELLED") {
      throw new ValidationError({ originalInvoiceId: "Pick an issued invoice of this client" });
    }
  }
  const taxType = determineTaxType({
    documentType: d.documentType,
    companyGstRegistered: !!company.gstin,
    companyStateCode: company.stateCode,
    clientGstTreatment: client.gstTreatment,
    clientStateCode: client.stateCode,
    clientCountry: client.country,
  });
  return { company, client, taxType };
}

/**
 * A milestone may be billed over several invoices (₹55,000 now, the rest later),
 * but never for more than its amount in total. Proformas are quotes and don't count.
 */
async function assertMilestonesFree(tx: Prisma.TransactionClient, ctx: Ctx, d: z.output<typeof invoiceSchema>, taxType: TaxType, invoiceId?: string) {
  const ids = d.lines.map((l) => l.milestoneId).filter((x): x is string => !!x);
  if (ids.length === 0) return;
  if (new Set(ids).size !== ids.length) throw new ValidationError({ lines: "The same milestone appears twice" });
  if (!d.projectId) throw new ValidationError({ projectId: "Pick the project the milestones belong to" });
  const ms = await tx.projectMilestone.findMany({ where: { id: { in: ids }, projectId: d.projectId, companyId: ctx.companyId } });
  if (ms.length !== ids.length) throw new ValidationError({ lines: "A milestone does not belong to this project" });
  if (d.documentType === "PROFORMA_INVOICE") return;
  const calc = calculateInvoice(d.lines, taxType);
  const others = await tx.invoiceItem.findMany({
    where: {
      milestoneId: { in: ids },
      invoice: { status: { not: "CANCELLED" }, documentType: { in: RECEIVABLE_TYPES }, ...(invoiceId ? { id: { not: invoiceId } } : {}) },
    },
    include: { invoice: { select: { invoiceNumber: true, totalAmount: true, amountCredited: true } } },
  });
  for (const [i, line] of d.lines.entries()) {
    if (!line.milestoneId) continue;
    const m = ms.find((x) => x.id === line.milestoneId)!;
    const prior = others.filter((o) => o.milestoneId === m.id);
    // already billed = line taxable, less any credit note share on that invoice
    const already = sum(prior.map((o) => {
      const total = D(o.invoice.totalAmount.toString());
      const credited = total.gt(0) ? D(o.taxableAmount.toString()).mul(o.invoice.amountCredited.toString()).div(total) : D(0);
      return round2(D(o.taxableAmount.toString()).minus(credited));
    }));
    const left = D(m.amount.toString()).minus(already);
    if (calc.lines[i].taxableAmount.gt(left.plus(0.01))) {
      const on = prior.map((o) => o.invoice.invoiceNumber ?? "a draft").join(", ");
      throw new ValidationError({
        lines: left.lte(0)
          ? `"${m.milestoneName}" is already fully billed (${on})`
          : `"${m.milestoneName}": only ${formatMoney(left)} left to bill (${formatMoney(already)} already on ${on}). Amounts are before GST.`,
      });
    }
  }
}

function itemsData(ctx: Ctx, d: z.output<typeof invoiceSchema>, taxType: TaxType) {
  const calc = calculateInvoice(d.lines, taxType);
  const items = d.lines.map((l, i) => {
    const r = calc.lines[i];
    return {
      companyId: ctx.companyId, sequence: i + 1, description: l.description, sacCode: l.sacCode, milestoneId: l.milestoneId,
      quantity: l.quantity, unitPrice: l.unitPrice, discountAmount: r.discountAmount.toFixed(2), taxableAmount: r.taxableAmount.toFixed(2),
      gstRate: r.gstRate.toFixed(2), cgstAmount: r.cgstAmount.toFixed(2), sgstAmount: r.sgstAmount.toFixed(2), igstAmount: r.igstAmount.toFixed(2),
      totalAmount: r.totalAmount.toFixed(2),
    };
  });
  const totals = {
    subtotal: calc.subtotal.toFixed(2), discountAmount: calc.discountAmount.toFixed(2), taxableAmount: calc.taxableAmount.toFixed(2),
    cgstAmount: calc.cgstAmount.toFixed(2), sgstAmount: calc.sgstAmount.toFixed(2), igstAmount: calc.igstAmount.toFixed(2),
    taxAmount: calc.taxAmount.toFixed(2), totalAmount: calc.totalAmount.toFixed(2), totalAmountBase: toBase(calc.totalAmount, 1).toFixed(2),
  };
  return { items, totals };
}

export async function saveDraftInvoice(ctx: Ctx, input: Record<string, unknown>, invoiceId?: string, db: PrismaClient = prisma) {
  assertCan(ctx, "invoice.createDraft");
  const d = parse(invoiceSchema, input);
  return db.$transaction(async (tx) => {
    // A draft in a closed month could never be issued — say so now, not at approval.
    await assertPeriodOpen(tx, ctx.companyId, d.invoiceDate);
    if (invoiceId) {
      const existing = await tx.invoice.findFirst({ where: { id: invoiceId, companyId: ctx.companyId } });
      if (!existing) throw new InvoiceRuleError("Invoice not found");
      if (existing.status !== "DRAFT") throw new InvoiceRuleError("Only drafts can be edited. Issued invoices are corrected with a credit or debit note.");
    }
    const { client, taxType } = await loadContext(tx, ctx, d);
    await assertMilestonesFree(tx, ctx, d, taxType, invoiceId);
    const { items, totals } = itemsData(ctx, d, taxType);
    const header = {
      clientId: d.clientId, projectId: d.projectId, documentType: d.documentType, originalInvoiceId: d.originalInvoiceId,
      invoiceDate: d.invoiceDate, dueDate: d.documentType === "PROFORMA_INVOICE" ? d.dueDate : d.dueDate,
      notes: d.notes, currency: "INR", exchangeRate: "1", taxType,
      placeOfSupply: client.country === "IN" ? client.stateCode : "96", // 96 = outside India (GST portal code)
      ...totals,
      balanceDue: "0",
    };
    let inv;
    if (invoiceId) {
      await tx.invoiceItem.deleteMany({ where: { invoiceId } });
      inv = await tx.invoice.update({ where: { id: invoiceId }, data: { ...header, items: { create: items } } });
    } else {
      inv = await tx.invoice.create({ data: { ...header, companyId: ctx.companyId, status: "DRAFT", createdById: ctx.userId, items: { create: items } } });
    }
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "invoice.create", entityType: "Invoice", entityId: inv.id, newValues: { ...d, totals } });
    return inv;
  });
}

export async function deleteDraftInvoice(ctx: Ctx, invoiceId: string, db: PrismaClient = prisma) {
  assertCan(ctx, "invoice.createDraft");
  return db.$transaction(async (tx) => {
    const inv = await tx.invoice.findFirst({ where: { id: invoiceId, companyId: ctx.companyId } });
    if (!inv) throw new InvoiceRuleError("Invoice not found");
    if (inv.status !== "DRAFT" || inv.invoiceNumber) throw new InvoiceRuleError("Only unnumbered drafts can be deleted");
    await tx.invoiceItem.deleteMany({ where: { invoiceId } });
    await tx.approval.deleteMany({ where: { entityType: "INVOICE", entityId: invoiceId, status: { not: "APPROVED" } } });
    await tx.invoice.delete({ where: { id: invoiceId } });
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "invoice.cancel", entityType: "Invoice", entityId: invoiceId, oldValues: { status: "DRAFT", deleted: true } });
  });
}

// ---------------------------------------------------------------------------
// Approval & issue
// ---------------------------------------------------------------------------

export async function submitInvoice(ctx: Ctx, invoiceId: string, db: PrismaClient = prisma) {
  assertCan(ctx, "invoice.submit");
  return db.$transaction(async (tx) => {
    const inv = await tx.invoice.findFirst({ where: { id: invoiceId, companyId: ctx.companyId } });
    if (!inv) throw new InvoiceRuleError("Invoice not found");
    if (inv.status !== "DRAFT") throw new InvoiceRuleError("Only drafts can be submitted");
    await tx.invoice.update({ where: { id: invoiceId }, data: { status: "PENDING_APPROVAL" } });
    await tx.approval.create({
      data: { companyId: ctx.companyId, entityType: inv.documentType === "DEBIT_NOTE" ? "DEBIT_NOTE" : "INVOICE", entityId: invoiceId, requestedById: ctx.userId, requiredRole: "FINANCE_MANAGER" },
    });
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "invoice.submit", entityType: "Invoice", entityId: invoiceId });
  });
}

export async function approveAndIssueInvoice(ctx: Ctx, invoiceId: string, db: PrismaClient = prisma, now = new Date()) {
  assertCan(ctx, "invoice.approve");
  return withFinancialTx(async (tx) => {
    const inv = await tx.invoice.findFirst({ where: { id: invoiceId, companyId: ctx.companyId } });
    if (!inv) throw new InvoiceRuleError("Invoice not found");
    if (inv.status !== "PENDING_APPROVAL") throw new InvoiceRuleError("Submit the invoice for approval first");
    const approval = await tx.approval.findFirst({ where: { entityId: invoiceId, status: "PENDING" }, orderBy: { createdAt: "desc" } });
    const decision = canDecideApproval({ approver: ctx, requestedById: approval?.requestedById ?? inv.createdById, requiredRole: "FINANCE_MANAGER" });
    if (!decision.allowed) throw new InvoiceRuleError(decision.reason ?? "Not allowed");
    // A creator approving their own work needs the founder (finance manager cannot self-approve).
    if (inv.createdById === ctx.userId && ctx.role !== "FOUNDER") throw new InvoiceRuleError("You cannot approve an invoice you created");
    await assertPeriodOpen(tx, ctx.companyId, inv.invoiceDate);

    const company = await tx.company.findUniqueOrThrow({ where: { id: ctx.companyId } });
    const { number, financialYear } = await nextDocumentNumber(tx, {
      companyId: ctx.companyId, documentType: inv.documentType === "FINAL_INVOICE" ? "TAX_INVOICE" : inv.documentType, date: inv.invoiceDate, fyStartMonth: company.financialYearStartMonth,
    });
    const receivable = RECEIVABLE_TYPES.includes(inv.documentType);
    await tx.invoice.update({
      where: { id: invoiceId },
      data: {
        invoiceNumber: number, financialYear, status: "ISSUED", approvedById: ctx.userId, approvedAt: now, issuedAt: now,
        balanceDue: receivable ? inv.totalAmount : "0",
      },
    });
    if (receivable) await recomputeInvoice(tx, invoiceId, now);
    if (approval) await tx.approval.update({ where: { id: approval.id }, data: { status: "APPROVED", approverId: ctx.userId, decidedAt: now } });
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "invoice.approve", entityType: "Invoice", entityId: invoiceId });
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "invoice.issue", entityType: "Invoice", entityId: invoiceId, newValues: { invoiceNumber: number, total: inv.totalAmount.toString() } });
    if (decision.selfApproval || inv.createdById === ctx.userId) {
      await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "approval.selfApproved", entityType: "Invoice", entityId: invoiceId });
    }
    return number;
  }, db);
}

export async function rejectInvoice(ctx: Ctx, invoiceId: string, comment: string, db: PrismaClient = prisma) {
  assertCan(ctx, "invoice.approve");
  if (!comment.trim()) throw new ValidationError({ comment: "Say what needs fixing" });
  return db.$transaction(async (tx) => {
    const inv = await tx.invoice.findFirst({ where: { id: invoiceId, companyId: ctx.companyId } });
    if (!inv || inv.status !== "PENDING_APPROVAL") throw new InvoiceRuleError("Nothing to reject");
    await tx.invoice.update({ where: { id: invoiceId }, data: { status: "DRAFT" } });
    await tx.approval.updateMany({ where: { entityId: invoiceId, status: "PENDING" }, data: { status: "REJECTED", approverId: ctx.userId, comments: comment.trim(), decidedAt: new Date() } });
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "invoice.approve", entityType: "Invoice", entityId: invoiceId, newValues: { rejected: true, comment } });
  });
}

/** Cancel an issued invoice that nobody has paid or credited (the number stays used). */
export async function cancelInvoice(ctx: Ctx, invoiceId: string, reason: string, db: PrismaClient = prisma) {
  assertCan(ctx, "invoice.approve");
  if (!reason.trim()) throw new ValidationError({ reason: "Give a reason" });
  return withFinancialTx(async (tx) => {
    const inv = await tx.invoice.findFirst({ where: { id: invoiceId, companyId: ctx.companyId } });
    if (!inv) throw new InvoiceRuleError("Invoice not found");
    if (!inv.invoiceNumber || inv.status === "CANCELLED") throw new InvoiceRuleError("Only issued invoices can be cancelled");
    if (D(inv.amountPaid.toString()).gt(0) || D(inv.amountCredited.toString()).gt(0)) {
      throw new InvoiceRuleError("This invoice has payments or credit notes. Issue a credit note for the unpaid part instead.");
    }
    const live = await tx.paymentAllocation.count({ where: { invoiceId, payment: { status: "POSTED" } } });
    if (live) throw new InvoiceRuleError("This invoice has payments allocated");
    await assertPeriodOpen(tx, ctx.companyId, inv.invoiceDate);
    await tx.invoice.update({ where: { id: invoiceId }, data: { status: "CANCELLED", cancelledAt: new Date(), balanceDue: "0", reason: reason.trim() } });
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "invoice.cancel", entityType: "Invoice", entityId: invoiceId, newValues: { reason } });
  }, db);
}

// ---------------------------------------------------------------------------
// Credit notes (reduce what the client owes) — finance manager / founder
// ---------------------------------------------------------------------------

export async function createCreditNote(
  ctx: Ctx,
  invoiceId: string,
  input: { amount: string; gstRate?: string; reason: string; date: string },
  db: PrismaClient = prisma,
) {
  assertCan(ctx, "creditNote.create");
  const d = parse(
    z.object({ amount: amount(false), gstRate: z.enum(["0", "5", "12", "18", "28"]).optional(), reason: z.string().trim().min(3, "Give a reason").max(500), date: dateString }),
    input,
  );
  return withFinancialTx(async (tx) => {
    const orig = await tx.invoice.findFirst({ where: { id: invoiceId, companyId: ctx.companyId }, include: { items: true } });
    if (!orig || !orig.invoiceNumber) throw new InvoiceRuleError("Invoice not found");
    if (!RECEIVABLE_TYPES.includes(orig.documentType) || orig.documentType === "DEBIT_NOTE") throw new InvoiceRuleError("Credit notes are issued against invoices");
    if (!(OPEN_STATUSES as readonly string[]).includes(orig.status)) throw new InvoiceRuleError("This invoice has no balance left to credit");
    if (d.date < orig.invoiceDate) throw new ValidationError({ date: "Credit note can't be dated before the invoice" });
    await assertPeriodOpen(tx, ctx.companyId, d.date);
    const rate = d.gstRate ?? orig.items[0]?.gstRate.toString().replace(/\.00$/, "") ?? "18";
    const calc = calculateInvoice([{ quantity: 1, unitPrice: d.amount, gstRate: rate }], orig.taxType);
    if (calc.totalAmount.gt(D(orig.balanceDue.toString()))) {
      throw new ValidationError({ amount: `Credit incl. GST (${formatMoney(calc.totalAmount)}) is more than the unpaid balance (${formatMoney(orig.balanceDue.toString())})` });
    }
    const company = await tx.company.findUniqueOrThrow({ where: { id: ctx.companyId } });
    const { number, financialYear } = await nextDocumentNumber(tx, { companyId: ctx.companyId, documentType: "CREDIT_NOTE", date: d.date, fyStartMonth: company.financialYearStartMonth });
    const line = calc.lines[0];
    const cn = await tx.invoice.create({
      data: {
        companyId: ctx.companyId, clientId: orig.clientId, projectId: orig.projectId, documentType: "CREDIT_NOTE", invoiceNumber: number, financialYear,
        originalInvoiceId: orig.id, invoiceDate: d.date, currency: orig.currency, exchangeRate: orig.exchangeRate, placeOfSupply: orig.placeOfSupply,
        taxType: orig.taxType, subtotal: calc.subtotal.toFixed(2), taxableAmount: calc.taxableAmount.toFixed(2), cgstAmount: calc.cgstAmount.toFixed(2),
        sgstAmount: calc.sgstAmount.toFixed(2), igstAmount: calc.igstAmount.toFixed(2), taxAmount: calc.taxAmount.toFixed(2),
        totalAmount: calc.totalAmount.toFixed(2), totalAmountBase: calc.totalAmount.toFixed(2), status: "ISSUED", reason: d.reason,
        createdById: ctx.userId, approvedById: ctx.userId, approvedAt: new Date(), issuedAt: new Date(),
        items: {
          create: [{
            companyId: ctx.companyId, sequence: 1, description: `Credit against ${orig.invoiceNumber}: ${d.reason}`, sacCode: orig.items[0]?.sacCode,
            quantity: "1", unitPrice: d.amount, taxableAmount: line.taxableAmount.toFixed(2), gstRate: line.gstRate.toFixed(2),
            cgstAmount: line.cgstAmount.toFixed(2), sgstAmount: line.sgstAmount.toFixed(2), igstAmount: line.igstAmount.toFixed(2), totalAmount: line.totalAmount.toFixed(2),
          }],
        },
      },
    });
    await recomputeInvoice(tx, orig.id);
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "creditNote.create", entityType: "Invoice", entityId: cn.id, newValues: { number, against: orig.invoiceNumber, total: calc.totalAmount.toFixed(2), reason: d.reason } });
    return cn;
  }, db);
}

/** Proforma → new draft tax invoice with the same lines. */
export async function convertProforma(ctx: Ctx, proformaId: string, db: PrismaClient = prisma) {
  assertCan(ctx, "invoice.createDraft");
  const pf = await db.invoice.findFirst({ where: { id: proformaId, companyId: ctx.companyId }, include: { items: { orderBy: { sequence: "asc" } } } });
  if (!pf || pf.documentType !== "PROFORMA_INVOICE" || pf.status !== "ISSUED") throw new InvoiceRuleError("Only issued proforma invoices can be converted");
  const settings = await db.companySettings.findUnique({ where: { companyId: ctx.companyId } });
  const today = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()));
  const due = new Date(today.getTime() + (settings?.defaultPaymentTermsDays ?? 15) * 86_400_000);
  const draft = await saveDraftInvoice(ctx, {
    documentType: "TAX_INVOICE", clientId: pf.clientId, projectId: pf.projectId ?? "", invoiceDate: today.toISOString().slice(0, 10),
    dueDate: due.toISOString().slice(0, 10), notes: `Against proforma ${pf.invoiceNumber}${pf.notes ? `\n${pf.notes}` : ""}`,
    lines: pf.items.map((i) => ({
      description: i.description, sacCode: i.sacCode ?? "", quantity: i.quantity.toString(), unitPrice: i.unitPrice.toString(),
      discountAmount: i.discountAmount.toString(), gstRate: String(Number(i.gstRate.toString()) || (settings?.defaultGstRate.toString() ?? "18")).replace(/\.0+$/, ""),
      milestoneId: i.milestoneId ?? "",
    })),
  }, undefined, db);
  return draft;
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export type InvoiceFilter = "all" | "draft" | "approval" | "unpaid" | "overdue" | "paid" | "proforma" | "notes" | "cancelled";

export async function listInvoices(ctx: Ctx, opts: { filter?: InvoiceFilter; q?: string; clientId?: string; projectId?: string } = {}, db: PrismaClient = prisma) {
  assertCan(ctx, "invoice.view");
  await refreshOverdue(ctx.companyId, new Date(), db);
  const f = opts.filter ?? "all";
  const where: Prisma.InvoiceWhereInput = { companyId: ctx.companyId };
  if (f === "draft") where.status = "DRAFT";
  if (f === "approval") where.status = "PENDING_APPROVAL";
  if (f === "unpaid") Object.assign(where, { status: { in: [...OPEN_STATUSES] }, documentType: { in: RECEIVABLE_TYPES } });
  if (f === "overdue") Object.assign(where, { status: "OVERDUE" });
  if (f === "paid") where.status = "PAID";
  if (f === "proforma") where.documentType = "PROFORMA_INVOICE";
  if (f === "notes") where.documentType = { in: ["CREDIT_NOTE", "DEBIT_NOTE"] };
  if (f === "cancelled") where.status = "CANCELLED";
  if (f === "all") where.status = { not: "CANCELLED" };
  if (opts.clientId) where.clientId = opts.clientId;
  if (opts.projectId) where.projectId = opts.projectId;
  const q = opts.q?.trim();
  if (q) where.OR = [{ invoiceNumber: { contains: q, mode: "insensitive" } }, { client: { clientName: { contains: q, mode: "insensitive" } } }, { project: { projectName: { contains: q, mode: "insensitive" } } }];
  return db.invoice.findMany({
    where,
    include: { client: { select: { clientName: true } }, project: { select: { projectName: true } } },
    orderBy: [{ invoiceDate: "desc" }, { createdAt: "desc" }],
    take: 500,
  });
}

export async function receivablesSummary(ctx: Ctx, today = new Date(), db: PrismaClient = prisma) {
  assertCan(ctx, "invoice.view");
  await refreshOverdue(ctx.companyId, today, db);
  const open = await db.invoice.findMany({
    where: { companyId: ctx.companyId, status: { in: [...OPEN_STATUSES] }, documentType: { in: RECEIVABLE_TYPES } },
    select: { balanceDue: true, dueDate: true },
  });
  const buckets: Record<AgingBucket, Decimal> = { CURRENT: D(0), "1_30": D(0), "31_60": D(0), "61_90": D(0), "90_PLUS": D(0) };
  for (const i of open) buckets[agingBucket(i.dueDate, today)] = buckets[agingBucket(i.dueDate, today)].plus(i.balanceDue.toString());
  const total = sum(open.map((i) => i.balanceDue.toString()));
  return { total, overdue: total.minus(buckets.CURRENT), buckets, count: open.length };
}

export async function getInvoice(ctx: Ctx, invoiceId: string, db: PrismaClient = prisma) {
  assertCan(ctx, "invoice.view");
  await refreshOverdue(ctx.companyId, new Date(), db);
  const inv = await db.invoice.findFirst({
    where: { id: invoiceId, companyId: ctx.companyId },
    include: {
      client: true,
      project: { select: { id: true, projectName: true, projectCode: true } },
      items: { orderBy: { sequence: "asc" }, include: { milestone: { select: { milestoneName: true } } } },
      originalInvoice: { select: { id: true, invoiceNumber: true, documentType: true } },
      adjustments: { where: { status: { not: "DRAFT" } }, select: { id: true, invoiceNumber: true, documentType: true, totalAmount: true, invoiceDate: true, reason: true, status: true } },
      allocations: { include: { payment: { select: { id: true, receiptNumber: true, paymentDate: true, status: true, paymentMethod: true, tdsAmount: true } } } },
    },
  });
  if (!inv) return null;
  const [approvals, people] = await Promise.all([
    db.approval.findMany({ where: { entityId: invoiceId }, orderBy: { createdAt: "desc" } }),
    db.companyUser.findMany({ where: { companyId: ctx.companyId }, include: { user: { select: { name: true } } } }),
  ]);
  const names = Object.fromEntries(people.map((p) => [p.userId, p.user.name]));
  return { invoice: inv, approvals, names, daysOverdue: inv.status === "OVERDUE" ? daysOverdue(inv.dueDate, new Date()) : 0 };
}

/** Ready-to-send email text (PRD §7.7). Sending through a provider comes later. */
export function invoiceEmail(inv: { invoiceNumber: string | null; documentType: DocumentType; totalAmount: { toString(): string }; balanceDue: { toString(): string }; dueDate: Date | null }, clientName: string, company: { legalName: string; phone?: string | null }, bankDetails?: string | null) {
  const label = DOC_LABEL[inv.documentType];
  const due = inv.dueDate ? inv.dueDate.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }) : null;
  const subject = `${label} ${inv.invoiceNumber} – ${company.legalName.replace(/ Pvt\.? Ltd\.?/i, "")}`;
  const body = [
    `Dear ${clientName},`,
    "",
    `Please find attached ${label.toLowerCase()} ${inv.invoiceNumber} for ${formatMoney(inv.totalAmount)}${due && inv.documentType !== "PROFORMA_INVOICE" ? `, due on ${due}` : ""}.`,
    D(inv.balanceDue.toString()).gt(0) && D(inv.balanceDue.toString()).lt(D(inv.totalAmount.toString())) ? `Amount outstanding: ${formatMoney(inv.balanceDue)}.` : "",
    "",
    bankDetails ? `Payment details:\n${bankDetails}` : "",
    "",
    "If TDS is deducted, please share the TDS certificate (Form 16A) so we can reconcile it.",
    "",
    "Thank you for your business.",
    "",
    "Regards,",
    company.legalName,
    company.phone ?? "",
  ].filter((l, i, a) => !(l === "" && a[i - 1] === "")).join("\n").trim();
  return { subject, body };
}

export { round2 };
