import Link from "next/link";
import { requireActor } from "@/lib/auth/context";
import { can } from "@/lib/permissions";
import { DOC_LABEL, listInvoices, receivablesSummary, type InvoiceFilter } from "@/modules/invoices/invoice.service";
import { cn } from "@/lib/utils/cn";
import { EmptyState, formatDate, LinkButton, Money, PageHeader, SearchBar, Stat, StatusBadge, Table, td, tdRight, th, thRight } from "@/components/ui";

export const dynamic = "force-dynamic";

const TABS: [InvoiceFilter, string][] = [
  ["all", "All"], ["unpaid", "Unpaid"], ["overdue", "Overdue"], ["approval", "Awaiting approval"], ["draft", "Drafts"],
  ["paid", "Paid"], ["proforma", "Proforma"], ["notes", "Credit / debit notes"], ["cancelled", "Cancelled"],
];
const STATUS_LABEL: Record<string, string> = { ISSUED: "Unpaid", PARTIALLY_PAID: "Part paid", OVERDUE: "Overdue", PAID: "Paid", PENDING_APPROVAL: "Needs approval" };
const STATUS_TONE: Record<string, string> = { ISSUED: "ON_HOLD", PARTIALLY_PAID: "ON_HOLD", OVERDUE: "CANCELLED", PAID: "ACTIVE" };

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<{ q?: string; f?: string }> }) {
  const actor = await requireActor("invoice.view");
  const { q, f } = await searchParams;
  const filter = (TABS.find(([k]) => k === f)?.[0] ?? "all") as InvoiceFilter;
  const [rows, ar] = await Promise.all([listInvoices(actor, { filter, q }), receivablesSummary(actor)]);

  return (
    <div>
      <PageHeader title="Invoices" subtitle="Bills, proformas, credit and debit notes" actions={can(actor, "invoice.createDraft") && <LinkButton href="/invoices/new">+ New invoice</LinkButton>} />

      <div className="mb-5 grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Clients owe" value={<Money value={ar.total} />} hint={`${ar.count} open invoice${ar.count === 1 ? "" : "s"}`} tone="pending" />
        <Stat label="Not yet due" value={<Money value={ar.buckets.CURRENT} />} />
        <Stat label="1–30 days late" value={<Money value={ar.buckets["1_30"]} />} tone={ar.buckets["1_30"].gt(0) ? "negative" : undefined} />
        <Stat label="31–60 days" value={<Money value={ar.buckets["31_60"]} />} tone={ar.buckets["31_60"].gt(0) ? "negative" : undefined} />
        <Stat label="61–90 days" value={<Money value={ar.buckets["61_90"]} />} tone={ar.buckets["61_90"].gt(0) ? "negative" : undefined} />
        <Stat label="90+ days" value={<Money value={ar.buckets["90_PLUS"]} />} tone={ar.buckets["90_PLUS"].gt(0) ? "negative" : undefined} />
      </div>

      <div className="mb-3 flex flex-wrap gap-1">
        {TABS.map(([key, label]) => (
          <Link key={key} href={`/invoices?${new URLSearchParams({ ...(key !== "all" ? { f: key } : {}), ...(q ? { q } : {}) })}`}
            className={cn("rounded-full px-3 py-1 text-sm", filter === key ? "bg-brand/10 font-medium text-brand-ink" : "text-ink-muted hover:bg-surface")}>
            {label}
          </Link>
        ))}
      </div>
      <SearchBar placeholder="Invoice no., client or project" defaultValue={q}>{f && <input type="hidden" name="f" value={f} />}</SearchBar>

      {rows.length === 0 ? (
        <EmptyState title="No invoices here" body={filter === "all" && !q ? "Create an invoice from a project milestone or from scratch." : undefined}
          action={filter === "all" && !q && can(actor, "invoice.createDraft") && <LinkButton href="/invoices/new">+ New invoice</LinkButton>} />
      ) : (
        <Table>
          <thead>
            <tr>
              <th className={th}>Number</th><th className={th}>Client / project</th><th className={th}>Date</th><th className={th}>Due</th>
              <th className={th}>Status</th><th className={thRight}>Total</th><th className={thRight}>Balance</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((i) => (
              <tr key={i.id} className="hover:bg-canvas/60">
                <td className={td}>
                  <Link href={`/invoices/${i.id}`} className="font-medium hover:text-brand-ink">{i.invoiceNumber ?? "Draft"}</Link>
                  <p className="text-xs text-ink-muted">{DOC_LABEL[i.documentType]}</p>
                </td>
                <td className={td}>{i.client.clientName}{i.project && <p className="text-xs text-ink-muted">{i.project.projectName}</p>}</td>
                <td className={td}>{formatDate(i.invoiceDate)}</td>
                <td className={td}>{i.documentType === "CREDIT_NOTE" || i.documentType === "PROFORMA_INVOICE" ? "—" : formatDate(i.dueDate)}</td>
                <td className={td}>
                  {i.documentType === "PROFORMA_INVOICE" && i.status === "ISSUED"
                    ? <StatusBadge status="DRAFT" label="Quote" />
                    : i.documentType === "CREDIT_NOTE"
                      ? <StatusBadge status="COMPLETED" label="Credit" />
                      : <StatusBadge status={STATUS_TONE[i.status] ?? i.status} label={STATUS_LABEL[i.status]} />}
                </td>
                <td className={tdRight}><Money value={i.documentType === "CREDIT_NOTE" ? i.totalAmount.negated().toString() : i.totalAmount.toString()} tone="auto" /></td>
                <td className={tdRight}>{["ISSUED", "PARTIALLY_PAID", "OVERDUE"].includes(i.status) && i.documentType !== "PROFORMA_INVOICE" ? <Money value={i.balanceDue.toString()} className="font-medium" /> : "—"}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}
