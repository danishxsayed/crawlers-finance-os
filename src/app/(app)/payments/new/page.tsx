import { prisma } from "@/lib/db/prisma";
import { requireActor } from "@/lib/auth/context";
import { METHODS, openInvoicesForClient } from "@/modules/payments/payment.service";
import { ensureDefaultAccounts } from "@/modules/settings/settings.service";
import { PageHeader, todayISO } from "@/components/ui";
import { PaymentForm } from "@/components/payments/PaymentForm";

export const dynamic = "force-dynamic";
const iso = (d?: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export default async function NewPaymentPage({ searchParams }: { searchParams: Promise<{ clientId?: string; invoiceId?: string }> }) {
  const actor = await requireActor("payment.record");
  const { clientId, invoiceId } = await searchParams;
  await ensureDefaultAccounts(actor.companyId);
  const [clients, accounts] = await Promise.all([
    prisma.client.findMany({ where: { companyId: actor.companyId, isArchived: false }, select: { id: true, clientName: true }, orderBy: { clientName: "asc" } }),
    prisma.financialAccount.findMany({ where: { companyId: actor.companyId, status: "ACTIVE" }, select: { id: true, accountName: true }, orderBy: { createdAt: "asc" } }),
  ]);
  const valid = clients.some((c) => c.id === clientId) ? clientId : undefined;
  const open = valid ? await openInvoicesForClient(actor, valid) : [];
  const today = todayISO();
  return (
    <div>
      <PageHeader title="Record payment" subtitle="Enter what reached the bank and any TDS the client deducted, then apply it to invoices." back={{ href: "/payments", label: "Payments" }} />
      <PaymentForm
        key={valid ?? "none"}
        clients={clients}
        accounts={accounts}
        methods={METHODS}
        clientId={valid}
        focusInvoiceId={invoiceId}
        today={today}
        openInvoices={open.map((i) => ({
          id: i.id, invoiceNumber: i.invoiceNumber ?? "", invoiceDate: iso(i.invoiceDate)!, dueDate: iso(i.dueDate), balanceDue: i.balanceDue.toString(),
          projectName: i.project?.projectName ?? null, overdue: i.status === "OVERDUE",
        }))}
      />
    </div>
  );
}
