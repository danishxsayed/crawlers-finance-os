import Link from "next/link";
import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/context";
import { can } from "@/lib/permissions";
import { getClient } from "@/modules/clients/client.service";
import { stateName } from "@/lib/india/states";
import { revisedContractValue } from "@/lib/financial/revenue";
import { sum } from "@/lib/financial/money";
import { Card, EmptyState, formatDate, LinkButton, Money, PageHeader, Stat, StatusBadge, Table, td, tdRight, th, thRight } from "@/components/ui";

export const dynamic = "force-dynamic";

const TREATMENT = { REGISTERED: "GST registered", UNREGISTERED: "Unregistered", EXPORT_LUT: "Export under LUT (no GST)", SEZ: "SEZ unit" } as const;
const METHOD: Record<string, string> = { BANK_TRANSFER: "Bank transfer", UPI: "UPI", CASH: "Cash", CHEQUE: "Cheque", PAYMENT_GATEWAY: "Gateway", OTHER: "Other" };

export default async function ClientPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor("client.view");
  const { id } = await params;
  const data = await getClient(actor, id);
  if (!data) notFound();
  const { client: c, summary: s, payments } = data;

  return (
    <div className="space-y-6">
      <PageHeader
        back={{ href: "/clients", label: "Clients" }}
        title={c.clientName}
        subtitle={[c.companyName, c.country === "IN" ? stateName(c.stateCode) : c.country].filter(Boolean).join(" · ")}
        actions={
          <>
            {can(actor, "client.manage") && <LinkButton variant="secondary" href={`/clients/${c.id}/edit`}>Edit</LinkButton>}
            {can(actor, "invoice.createDraft") && <LinkButton variant="secondary" href={`/invoices/new?clientId=${c.id}`}>New invoice</LinkButton>}
            {can(actor, "payment.record") && <LinkButton variant="secondary" href={`/payments/new?clientId=${c.id}`}>Record payment</LinkButton>}
            {can(actor, "project.manage") && <LinkButton href={`/projects/new?clientId=${c.id}`}>+ New project</LinkButton>}
          </>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Contract value" value={<Money value={s.contractValue} />} hint={`${s.activeProjects} active · ${s.completedProjects} completed`} />
        <Stat label="Earned" value={<Money value={s.earned} />} tone="positive" />
        <Stat label="Received" value={<Money value={s.received} />} hint={`Invoiced ${new Intl.NumberFormat("en-IN").format(s.invoiced.toNumber())}`} />
        <Stat label="Pending" value={<Money value={s.pending} />} hint={s.overdue.gt(0) ? `Overdue ₹${new Intl.NumberFormat("en-IN").format(s.overdue.toNumber())}` : "Nothing overdue"} tone={s.overdue.gt(0) ? "negative" : "pending"} />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Details" className="lg:col-span-1">
          <dl className="space-y-3 text-sm">
            {[
              ["GST", TREATMENT[c.gstTreatment]],
              ["GSTIN", c.gstin ?? "—"],
              ["Email", c.email ?? "—"],
              ["Phone", c.phone ?? "—"],
              ["Billing address", c.billingAddress ?? "—"],
              ["Notes", c.notes ?? "—"],
            ].map(([k, v]) => (
              <div key={k}>
                <dt className="text-xs text-ink-muted">{k}</dt>
                <dd className="whitespace-pre-line">{v}</dd>
              </div>
            ))}
          </dl>
        </Card>

        <div className="space-y-6 lg:col-span-2">
          <Card title="Projects">
            {c.projects.length === 0 ? (
              <EmptyState title="No projects yet" action={can(actor, "project.manage") && <LinkButton href={`/projects/new?clientId=${c.id}`}>+ New project</LinkButton>} />
            ) : (
              <Table>
                <thead>
                  <tr><th className={th}>Project</th><th className={th}>Status</th><th className={thRight}>Contract</th><th className={thRight}>Earned</th></tr>
                </thead>
                <tbody>
                  {c.projects.map((p) => (
                    <tr key={p.id}>
                      <td className={td}>
                        <Link href={`/projects/${p.id}`} className="font-medium hover:text-brand-ink">{p.projectName}</Link>
                        <p className="text-xs text-ink-muted">{p.projectCode}</p>
                      </td>
                      <td className={td}><StatusBadge status={p.status} /></td>
                      <td className={tdRight}><Money value={revisedContractValue(p.contractValue.toString(), p.variations.map((v) => ({ amount: v.amount.toString(), status: v.status })))} /></td>
                      <td className={tdRight}><Money value={sum(p.revenueEntries.map((r) => r.amountBase.toString()))} /></td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>

          <Card title="Payment history">
            {payments.length === 0 ? (
              <p className="text-sm text-ink-muted">No payments recorded yet.</p>
            ) : (
              <Table>
                <thead>
                  <tr><th className={th}>Date</th><th className={th}>Receipt</th><th className={th}>Method</th><th className={th}>Reference</th><th className={thRight}>Received</th><th className={thRight}>TDS</th></tr>
                </thead>
                <tbody>
                  {payments.map((p) => (
                    <tr key={p.id}>
                      <td className={td}>{formatDate(p.paymentDate)}</td>
                      <td className={td}><Link href={`/payments/${p.id}`} className="hover:text-brand-ink">{p.receiptNumber}</Link></td>
                      <td className={td}>{METHOD[p.paymentMethod]}</td>
                      <td className={td}>{p.transactionRef ?? "—"}</td>
                      <td className={tdRight}><Money value={p.amountReceived.toString()} /></td>
                      <td className={tdRight}><Money value={p.tdsAmount.toString()} /></td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
