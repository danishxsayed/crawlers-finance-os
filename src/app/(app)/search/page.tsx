import Link from "next/link";
import { prisma } from "@/lib/db/prisma";
import { requireActor } from "@/lib/auth/context";
import { can } from "@/lib/permissions";
import { Card, EmptyState, formatDate, Money, PageHeader, StatusBadge } from "@/components/ui";
import { DOC_LABEL } from "@/modules/invoices/invoice.service";

export const dynamic = "force-dynamic";

export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const actor = await requireActor("dashboard.view");
  const q = (await searchParams).q?.trim() ?? "";
  const like = { contains: q, mode: "insensitive" as const };
  const c = actor.companyId;
  const [clients, projects, invoices, payments] = q.length < 2 ? [[], [], [], []] : await Promise.all([
    can(actor, "client.view") ? prisma.client.findMany({ where: { companyId: c, OR: [{ clientName: like }, { companyName: like }, { gstin: like }, { email: like }] }, take: 10 }) : [],
    can(actor, "project.view") ? prisma.project.findMany({ where: { companyId: c, OR: [{ projectName: like }, { projectCode: like }] }, include: { client: { select: { clientName: true } } }, take: 10 }) : [],
    can(actor, "invoice.view") ? prisma.invoice.findMany({ where: { companyId: c, OR: [{ invoiceNumber: like }, { client: { clientName: like } }] }, include: { client: { select: { clientName: true } } }, orderBy: { invoiceDate: "desc" }, take: 15 }) : [],
    can(actor, "payment.view") ? prisma.payment.findMany({ where: { companyId: c, OR: [{ receiptNumber: like }, { transactionRef: like }, { client: { clientName: like } }] }, include: { client: { select: { clientName: true } } }, orderBy: { paymentDate: "desc" }, take: 10 }) : [],
  ]);
  const total = clients.length + projects.length + invoices.length + payments.length;
  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader title={q ? `Results for “${q}”` : "Search"} />
      <form className="flex gap-2"><input name="q" defaultValue={q} autoFocus className="w-full max-w-md rounded-md border border-line bg-surface px-3 py-2 text-sm" placeholder="Type at least 2 letters" /></form>
      {q.length >= 2 && total === 0 && <EmptyState title="Nothing found" />}
      {clients.length > 0 && <Card title="Clients"><ul className="divide-y divide-line text-sm">{clients.map((x) => <li key={x.id} className="py-2"><Link className="font-medium hover:text-brand-ink" href={`/clients/${x.id}`}>{x.clientName}</Link> <span className="text-ink-muted">{x.companyName}</span></li>)}</ul></Card>}
      {projects.length > 0 && <Card title="Projects"><ul className="divide-y divide-line text-sm">{projects.map((x) => <li key={x.id} className="flex justify-between py-2"><span><Link className="font-medium hover:text-brand-ink" href={`/projects/${x.id}`}>{x.projectName}</Link> <span className="text-ink-muted">{x.projectCode} · {x.client.clientName}</span></span><StatusBadge status={x.status} /></li>)}</ul></Card>}
      {invoices.length > 0 && <Card title="Invoices"><ul className="divide-y divide-line text-sm">{invoices.map((x) => <li key={x.id} className="flex justify-between py-2"><span><Link className="font-medium hover:text-brand-ink" href={`/invoices/${x.id}`}>{x.invoiceNumber ?? "Draft"}</Link> <span className="text-ink-muted">{DOC_LABEL[x.documentType]} · {x.client.clientName} · {formatDate(x.invoiceDate)}</span></span><Money value={x.totalAmount.toString()} /></li>)}</ul></Card>}
      {payments.length > 0 && <Card title="Payments"><ul className="divide-y divide-line text-sm">{payments.map((x) => <li key={x.id} className="flex justify-between py-2"><span><Link className="font-medium hover:text-brand-ink" href={`/payments/${x.id}`}>{x.receiptNumber}</Link> <span className="text-ink-muted">{x.client.clientName} · {x.transactionRef ?? ""}</span></span><Money value={x.amountReceived.toString()} /></li>)}</ul></Card>}
    </div>
  );
}
