import Link from "next/link";
import { requireActor } from "@/lib/auth/context";
import { can } from "@/lib/permissions";
import { listPayments, METHODS } from "@/modules/payments/payment.service";
import { EmptyState, formatDate, LinkButton, Money, PageHeader, SearchBar, Stat, StatusBadge, Table, td, tdRight, th, thRight } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const actor = await requireActor("payment.view");
  const { q } = await searchParams;
  const { rows, totals } = await listPayments(actor, { q });
  return (
    <div>
      <PageHeader title="Payments" subtitle="Money received from clients" actions={can(actor, "payment.record") && <LinkButton href="/payments/new">+ Record payment</LinkButton>} />
      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <Stat label="Received (bank / cash)" value={<Money value={totals.received} />} tone="positive" />
        <Stat label="TDS deducted by clients" value={<Money value={totals.tds} />} hint="Claim via Form 26AS" />
        <Stat label="Unapplied credit" value={<Money value={totals.unallocated} />} hint="Advances not yet matched to invoices" tone={totals.unallocated.gt(0) ? "pending" : undefined} />
      </div>
      <SearchBar placeholder="Receipt no., UTR or client" defaultValue={q} />
      {rows.length === 0 ? (
        <EmptyState title="No payments yet" action={can(actor, "payment.record") && <LinkButton href="/payments/new">+ Record payment</LinkButton>} />
      ) : (
        <Table>
          <thead>
            <tr><th className={th}>Receipt</th><th className={th}>Client</th><th className={th}>Date</th><th className={th}>Method / ref</th><th className={thRight}>Received</th><th className={thRight}>TDS</th><th className={thRight}>Unapplied</th></tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id} className={p.status === "VOID" ? "text-ink-muted" : "hover:bg-canvas/60"}>
                <td className={td}>
                  <Link href={`/payments/${p.id}`} className="font-medium hover:text-brand-ink">{p.receiptNumber}</Link>
                  {p.status === "VOID" && <> <StatusBadge status="CANCELLED" label="Void" /></>}
                </td>
                <td className={td}>{p.client.clientName}</td>
                <td className={td}>{formatDate(p.paymentDate)}</td>
                <td className={td}>{METHODS.find((m) => m.value === p.paymentMethod)?.label.split(" (")[0]}<p className="text-xs text-ink-muted">{p.transactionRef ?? "—"}</p></td>
                <td className={tdRight}><Money value={p.amountReceived.toString()} /></td>
                <td className={tdRight}><Money value={p.tdsAmount.toString()} /></td>
                <td className={tdRight}>{p.status === "POSTED" && p.unallocatedAmount.gt(0) ? <Money value={p.unallocatedAmount.toString()} className="text-pending" /> : "—"}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}
