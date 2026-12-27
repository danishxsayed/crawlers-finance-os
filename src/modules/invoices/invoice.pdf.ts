/** Loads invoice / payment data and renders the PDF (used by the download routes). */
import "server-only";
import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { assertCan, type Actor } from "@/lib/permissions";
import { renderInvoicePdf, renderReceiptPdf, type CompanyInfo } from "@/lib/pdf/documents";
import { getCompanyProfile } from "@/modules/settings/settings.service";
import { DOC_LABEL } from "./invoice.service";
import { METHODS } from "@/modules/payments/payment.service";

type Ctx = Actor & { companyId: string };

async function companyInfo(companyId: string, db: PrismaClient): Promise<CompanyInfo> {
  const { company, settings } = await getCompanyProfile(companyId, db);
  return { ...company, bankDetails: settings.bankDetails, upiId: settings.upiId, invoiceTerms: settings.invoiceTerms, lutNumber: settings.lutNumber, signatoryName: settings.signatoryName,
    signatureImage: settings.signatureImage ? Buffer.from(settings.signatureImage) : null, signatureHasText: settings.signatureHasText };
}

export async function invoicePdf(ctx: Ctx, invoiceId: string, db: PrismaClient = prisma) {
  assertCan(ctx, "invoice.view");
  const inv = await db.invoice.findFirst({
    where: { id: invoiceId, companyId: ctx.companyId },
    include: { client: true, project: true, items: { orderBy: { sequence: "asc" } }, originalInvoice: { select: { invoiceNumber: true, invoiceDate: true } } },
  });
  if (!inv) return null;
  const title = inv.documentType === "TAX_INVOICE" || inv.documentType === "FINAL_INVOICE"
    ? inv.taxType === "NONE" ? "INVOICE" : "TAX INVOICE"
    : DOC_LABEL[inv.documentType].toUpperCase();
  const buf = await renderInvoicePdf({
    title,
    number: inv.invoiceNumber,
    status: inv.status,
    documentType: inv.documentType,
    invoiceDate: inv.invoiceDate,
    dueDate: inv.dueDate,
    placeOfSupply: inv.placeOfSupply,
    taxType: inv.taxType,
    projectName: inv.project?.projectName,
    reference: inv.originalInvoice ? `Against invoice ${inv.originalInvoice.invoiceNumber} dated ${inv.originalInvoice.invoiceDate.toLocaleDateString("en-IN", { timeZone: "UTC" })}` : null,
    reason: inv.documentType === "CREDIT_NOTE" ? inv.reason : null,
    company: await companyInfo(ctx.companyId, db),
    client: inv.client,
    lines: inv.items.map((i) => ({ ...i, sacCode: i.sacCode, quantity: i.quantity.toString(), unitPrice: i.unitPrice.toString(), discountAmount: i.discountAmount.toString(), taxableAmount: i.taxableAmount.toString(), gstRate: i.gstRate.toString(), totalAmount: i.totalAmount.toString() })),
    totals: {
      subtotal: inv.subtotal.toString(), discountAmount: inv.discountAmount.toString(), taxableAmount: inv.taxableAmount.toString(),
      cgstAmount: inv.cgstAmount.toString(), sgstAmount: inv.sgstAmount.toString(), igstAmount: inv.igstAmount.toString(),
      taxAmount: inv.taxAmount.toString(), totalAmount: inv.totalAmount.toString(), amountPaid: inv.amountPaid.toString(),
      amountCredited: inv.amountCredited.toString(), balanceDue: inv.balanceDue.toString(),
    },
    notes: inv.notes,
  });
  const name = (inv.invoiceNumber ?? `DRAFT-${inv.id.slice(-6)}`).replace(/\//g, "-");
  return { buffer: buf, filename: `${name}.pdf` };
}

export async function receiptPdf(ctx: Ctx, paymentId: string, db: PrismaClient = prisma) {
  assertCan(ctx, "payment.view");
  const p = await db.payment.findFirst({
    where: { id: paymentId, companyId: ctx.companyId },
    include: { client: true, financialAccount: true, allocations: { include: { invoice: { select: { invoiceNumber: true, balanceDue: true } } }, orderBy: { createdAt: "asc" } } },
  });
  if (!p) return null;
  const buf = await renderReceiptPdf({
    receiptNumber: p.receiptNumber,
    paymentDate: p.paymentDate,
    void: p.status === "VOID",
    company: await companyInfo(ctx.companyId, db),
    client: p.client,
    amountReceived: p.amountReceived.toString(),
    tdsAmount: p.tdsAmount.toString(),
    grossAmount: p.grossAmount.toString(),
    unallocatedAmount: p.unallocatedAmount.toString(),
    method: METHODS.find((m) => m.value === p.paymentMethod)?.label ?? p.paymentMethod,
    reference: p.transactionRef,
    account: p.financialAccount.accountName,
    allocations: p.allocations.map((a) => ({ invoiceNumber: a.invoice.invoiceNumber ?? "—", allocated: a.allocatedAmount.toString(), balanceAfter: a.invoice.balanceDue.toString() })),
    notes: p.notes,
  });
  return { buffer: buf, filename: `${p.receiptNumber.replace(/\//g, "-")}.pdf` };
}
