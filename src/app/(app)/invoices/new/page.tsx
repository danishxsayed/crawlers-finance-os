import { requireActor } from "@/lib/auth/context";
import { prisma } from "@/lib/db/prisma";
import { invoiceFormData } from "@/modules/invoices/invoice.formdata";
import { PageHeader } from "@/components/ui";
import { InvoiceForm, type LineRow } from "@/components/invoices/InvoiceForm";

export const dynamic = "force-dynamic";

export default async function NewInvoicePage({ searchParams }: { searchParams: Promise<{ clientId?: string; projectId?: string; milestoneId?: string; type?: string }> }) {
  const actor = await requireActor("invoice.createDraft");
  const sp = await searchParams;
  const data = await invoiceFormData(actor.companyId);
  const initial: Record<string, string> = {};
  let lines: LineRow[] | undefined;
  if (sp.type) initial.documentType = sp.type;
  if (sp.clientId) initial.clientId = sp.clientId;
  if (sp.projectId) {
    const p = data.projects.find((x) => x.id === sp.projectId);
    if (p) {
      initial.clientId = p.clientId;
      initial.projectId = p.id;
      const m = p.milestones.find((x) => x.id === sp.milestoneId && !x.billed);
      if (m) {
        lines = [{ description: `${p.projectName} — ${m.milestoneName}${Number(m.remaining) < Number(m.amount) - 0.005 ? " (balance)" : ""}`, sacCode: data.company.defaultSac, quantity: "1", unitPrice: m.remaining ?? m.amount, discountAmount: "", gstRate: data.company.defaultGstRate, milestoneId: m.id }];
        if (m.isBillingOnly) initial.documentType = "ADVANCE_INVOICE";
      }
    }
  }
  const noClients = (await prisma.client.count({ where: { companyId: actor.companyId } })) === 0;
  return (
    <div>
      <PageHeader title="New invoice" subtitle="Saved as a draft. A finance manager or the founder approves it, and the number is given when it's issued." back={{ href: "/invoices", label: "Invoices" }} />
      {noClients ? <p className="text-sm text-ink-muted">Add a client first.</p> : <InvoiceForm data={data} initial={initial} initialLines={lines} />}
    </div>
  );
}
