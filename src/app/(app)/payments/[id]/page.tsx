import { MoneyInput } from "@/components/ui/MoneyInput";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/context";
import { can } from "@/lib/permissions";
import { getPayment, METHODS, openInvoicesForClient } from "@/modules/payments/payment.service";
import { Card, formatDate, Money, PageHeader, StatusBadge, buttonClass } from "@/components/ui";
import { ConfirmButton, Submit } from "@/components/ui/form";
import { ActionForm } from "@/components/ui/ActionForm";
import { paymentCommand } from "../actions";

import { DownloadDone } from "@/components/ui/DoneButton";
export const dynamic = "force-dynamic";

export default async function PaymentPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor("payment.view");
  const { id } = await params;
  const r = await getPayment(actor, id);
  if (!r) notFound();
  const { payment: p, names } = r;
  const posted = p.status === "POSTED";
  const open = posted && p.unallocatedAmount.gt(0) ? await openInvoicesForClient(actor, p.clientId) : [];
  const receipt = `/api/payments/${p.id}/receipt`;

  return (
    <div className="space-y-6">
      <PageHeader
        back={{ href: "/payments", label: "Payments" }}
        title={<span className="flex items-center gap-2">{p.receiptNumber} {!posted && <StatusBadge status="CANCELLED" label="Void" />}</span>}
        subtitle={<><Link href={`/clients/${p.clientId}`} className="hover:text-brand-ink">{p.client.clientName}</Link> · {formatDate(p.paymentDate)}</>}
        actions={<DownloadDone href={`${receipt}?download`} label="Download receipt" backHref={p.allocations.length === 1 ? `/invoices/${p.allocations[0].invoiceId}` : "/payments"} />}
      />
      {!posted && <p className="rounded-lg border border-negative/30 bg-negative/5 px-4 py-3 text-sm">Voided by {names[p.voidedById ?? ""] ?? "—"} on {formatDate(p.voidedAt)}: {p.voidReason}</p>}

      <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
        <div className="overflow-hidden rounded-lg border border-line bg-surface">
          <iframe src={receipt} title="Receipt PDF" className="h-[900px] w-full" />
        </div>
        <div className="space-y-6">
          <Card title="Payment">
            <dl className="space-y-1.5 text-sm">
              <Row k="Received" v={<Money value={p.amountReceived.toString()} />} />
              <Row k="TDS deducted" v={<Money value={p.tdsAmount.toString()} />} />
              <Row k="Settles" v={<Money value={p.grossAmount.toString()} className="font-semibold" />} />
              <Row k="Unapplied credit" v={<Money value={p.unallocatedAmount.toString()} className={p.unallocatedAmount.gt(0) ? "text-pending" : ""} />} />
              <Row k="Method" v={METHODS.find((m) => m.value === p.paymentMethod)?.label ?? p.paymentMethod} />
              <Row k="Reference" v={p.transactionRef ?? "—"} />
              <Row k="Account" v={p.financialAccount.accountName} />
              <Row k="Recorded by" v={names[p.createdById] ?? "—"} />
            </dl>
          </Card>

          <Card title="Applied to">
            {p.allocations.length === 0 ? <p className="text-sm text-ink-muted">Not applied to any invoice yet.</p> : (
              <ul className="divide-y divide-line text-sm">
                {p.allocations.map((a) => (
                  <li key={a.id} className="flex justify-between py-2">
                    <Link href={`/invoices/${a.invoice.id}`} className="hover:text-brand-ink">{a.invoice.invoiceNumber}</Link>
                    <Money value={a.allocatedAmount.toString()} />
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {posted && p.unallocatedAmount.gt(0) && can(actor, "payment.allocate") && (
            <Card title="Apply the credit">
              {open.length === 0 ? <p className="text-sm text-ink-muted">No unpaid invoices for this client yet. Come back after the next invoice is issued.</p> : (
                <ActionForm action={paymentCommand} hidden={{ command: "allocate", paymentId: p.id }} inline={false}>
                  {open.map((i) => (
                    <label key={i.id} className="flex items-center justify-between gap-2 text-sm">
                      <span>{i.invoiceNumber} <span className="text-xs text-ink-muted">(owes <Money value={i.balanceDue.toString()} />)</span></span>
                      <MoneyInput name={`alloc_${i.id}`} placeholder="0" className="w-32 rounded-md border border-line px-2 py-1 text-right" />
                    </label>
                  ))}
                  <Submit>Apply</Submit>
                </ActionForm>
              )}
            </Card>
          )}

          {posted && can(actor, "payment.void") && (
            <details className="rounded-lg border border-negative/20 bg-surface">
              <summary className="cursor-pointer px-5 py-3 text-sm font-medium text-negative">Void payment…</summary>
              <div className="border-t border-line p-5">
                <ActionForm action={paymentCommand} hidden={{ command: "void", paymentId: p.id }} inline={false}>
                  <p className="text-xs text-ink-muted">For payments entered by mistake. The bank entry is reversed and the invoices become unpaid again. The receipt number stays used.</p>
                  <input name="reason" required placeholder="Reason" className="w-full rounded-md border border-line px-3 py-2 text-sm" />
                  <ConfirmButton label="Void payment" variant="danger" confirmLabel="Yes, void" question="This cannot be undone." />
                </ActionForm>
              </div>
            </details>
          )}
        </div>
      </div>
    </div>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return <div className="flex justify-between gap-3"><dt className="text-ink-muted">{k}</dt><dd className="text-right">{v}</dd></div>;
}
