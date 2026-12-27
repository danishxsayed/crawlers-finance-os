import { notFound, redirect } from "next/navigation";
import { requireActor } from "@/lib/auth/context";
import { getInvoice } from "@/modules/invoices/invoice.service";
import { invoiceFormData } from "@/modules/invoices/invoice.formdata";
import { PageHeader } from "@/components/ui";
import { InvoiceForm } from "@/components/invoices/InvoiceForm";

export const dynamic = "force-dynamic";
const iso = (d?: Date | null) => (d ? d.toISOString().slice(0, 10) : "");

export default async function EditInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor("invoice.createDraft");
  const { id } = await params;
  const r = await getInvoice(actor, id);
  if (!r) notFound();
  const inv = r.invoice;
  if (inv.status !== "DRAFT") redirect(`/invoices/${id}`);
  const data = await invoiceFormData(actor.companyId, id);
  return (
    <div>
      <PageHeader title="Edit draft invoice" back={{ href: `/invoices/${id}`, label: "Back" }} />
      <InvoiceForm
        data={data}
        initial={{
          id, documentType: inv.documentType, clientId: inv.clientId, projectId: inv.projectId ?? "", originalInvoiceId: inv.originalInvoiceId ?? "",
          invoiceDate: iso(inv.invoiceDate), dueDate: iso(inv.dueDate), notes: inv.notes ?? "",
        }}
        initialLines={inv.items.map((i) => ({
          description: i.description, sacCode: i.sacCode ?? "", quantity: i.quantity.toString(), unitPrice: i.unitPrice.toString(),
          discountAmount: i.discountAmount.isZero() ? "" : i.discountAmount.toString(), gstRate: String(Number(i.gstRate.toString())), milestoneId: i.milestoneId ?? "",
        }))}
      />
    </div>
  );
}
