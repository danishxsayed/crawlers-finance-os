import { milestoneBilling } from "@/lib/financial/milestone-billing";
import { prisma } from "@/lib/db/prisma";
import type { InvoiceFormData } from "@/components/invoices/InvoiceForm";
import { RECEIVABLE_TYPES } from "./invoice.service";
import { getCompanyProfile } from "@/modules/settings/settings.service";

/** Everything the invoice form needs, for one company. */
export async function invoiceFormData(companyId: string, editingInvoiceId?: string): Promise<InvoiceFormData> {
  const [{ company, settings }, clients, projects, billed, issued] = await Promise.all([
    getCompanyProfile(companyId),
    prisma.client.findMany({ where: { companyId, isArchived: false }, select: { id: true, clientName: true, stateCode: true, country: true, gstTreatment: true }, orderBy: { clientName: "asc" } }),
    prisma.project.findMany({
      where: { companyId, archivedAt: null, status: { in: ["ACTIVE", "ON_HOLD", "COMPLETED"] } },
      select: { id: true, clientId: true, projectName: true, milestones: { where: { status: { not: "CANCELLED" } }, orderBy: { sequence: "asc" }, select: { id: true, milestoneName: true, amount: true, isBillingOnly: true } } },
      orderBy: { projectName: "asc" },
    }),
    prisma.invoiceItem.findMany({
      where: { companyId, milestoneId: { not: null }, invoice: { status: { not: "CANCELLED" }, documentType: { in: RECEIVABLE_TYPES }, ...(editingInvoiceId ? { id: { not: editingInvoiceId } } : {}) } },
      select: { milestoneId: true, taxableAmount: true, invoice: { select: { id: true, invoiceNumber: true, status: true, documentType: true, totalAmount: true, amountPaid: true, amountCredited: true } } },
    }),
    prisma.invoice.findMany({
      where: { companyId, invoiceNumber: { not: null }, documentType: { in: ["TAX_INVOICE", "ADVANCE_INVOICE", "FINAL_INVOICE"] }, status: { not: "CANCELLED" } },
      select: { id: true, clientId: true, invoiceNumber: true },
      orderBy: { invoiceDate: "desc" },
      take: 300,
    }),
  ]);
  const linesFor = (id: string) => billed.filter((b) => b.milestoneId === id);
  return {
    company: {
      stateCode: company.stateCode,
      gstRegistered: !!company.gstin,
      defaultSac: settings.defaultSacCode,
      defaultGstRate: String(Number(settings.defaultGstRate.toString())),
      paymentTermsDays: settings.defaultPaymentTermsDays,
    },
    clients,
    projects: projects.map((p) => ({
      ...p,
      milestones: p.milestones.map((m) => {
        const b = milestoneBilling(m.amount.toString(), linesFor(m.id));
        // billed = nothing left to bill; remaining = what a new invoice can still bill (before GST)
        return { id: m.id, milestoneName: m.milestoneName, amount: m.amount.toString(), isBillingOnly: m.isBillingOnly, billed: b.fullyBilled, remaining: b.toBill.toFixed(2) };
      }),
    })),
    issuedInvoices: issued.map((i) => ({ ...i, invoiceNumber: i.invoiceNumber! })),
  };
}
