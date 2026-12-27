import { MoneyInput } from "@/components/ui/MoneyInput";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/context";
import { can } from "@/lib/permissions";
import { DOC_LABEL, getInvoice, invoiceEmail, RECEIVABLE_TYPES } from "@/modules/invoices/invoice.service";
import { getCompanyProfile } from "@/modules/settings/settings.service";
import { formatMoney } from "@/lib/financial/money";
import { Card, formatDate, LinkButton, Money, PageHeader, StatusBadge, buttonClass, todayISO } from "@/components/ui";
import { ConfirmButton, Submit } from "@/components/ui/form";
import { ActionForm } from "@/components/ui/ActionForm";
import { CopyButton } from "@/components/ui/CopyButton";
import { invoiceCommand } from "../actions";

import { DownloadDone } from "@/components/ui/DoneButton";
export const dynamic = "force-dynamic";
const STATUS_LABEL: Record<string, string> = { ISSUED: "Unpaid", PARTIALLY_PAID: "Part paid", OVERDUE: "Overdue", PAID: "Paid", PENDING_APPROVAL: "Needs approval" };
const STATUS_TONE: Record<string, string> = { ISSUED: "ON_HOLD", PARTIALLY_PAID: "ON_HOLD", OVERDUE: "CANCELLED", PAID: "ACTIVE" };

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor("invoice.view");
  const { id } = await params;
  const r = await getInvoice(actor, id);
  if (!r) notFound();
  const { invoice: inv, approvals, names, daysOverdue } = r;
  const receivable = RECEIVABLE_TYPES.includes(inv.documentType);
  const open = receivable && ["ISSUED", "PARTIALLY_PAID", "OVERDUE"].includes(inv.status);
  const lastRejection = approvals.find((a) => a.status === "REJECTED");
  const pending = approvals.find((a) => a.status === "PENDING");
  const { company, settings } = await getCompanyProfile(actor.companyId);
  const email = inv.invoiceNumber ? invoiceEmail(inv, inv.client.clientName, company, settings.bankDetails) : null;
  const pdfUrl = `/api/invoices/${inv.id}/pdf`;
  const canApprove = can(actor, "invoice.approve");
  const isCreatorNonFounder = inv.createdById === actor.userId && actor.role !== "FOUNDER";
  const badge = inv.documentType === "PROFORMA_INVOICE" && inv.status === "ISSUED"
    ? <StatusBadge status="DRAFT" label="Quote" />
    : <StatusBadge status={STATUS_TONE[inv.status] ?? inv.status} label={STATUS_LABEL[inv.status]} />;

  return (
    <div className="space-y-6">
      <PageHeader
        back={{ href: "/invoices", label: "Invoices" }}
        title={<span className="flex flex-wrap items-center gap-2">{inv.invoiceNumber ?? `Draft ${DOC_LABEL[inv.documentType].toLowerCase()}`} {badge}</span>}
        subtitle={
          <>
            {DOC_LABEL[inv.documentType]} · <Link href={`/clients/${inv.clientId}`} className="hover:text-brand-ink">{inv.client.clientName}</Link>
            {inv.project && <> · <Link href={`/projects/${inv.project.id}`} className="hover:text-brand-ink">{inv.project.projectName}</Link></>}
            {inv.status === "OVERDUE" && <span className="text-negative"> · {daysOverdue} days overdue</span>}
          </>
        }
        actions={
          <>
            <DownloadDone href={`${pdfUrl}?download`} label="Download PDF" backHref={inv.project ? `/projects/${inv.project.id}` : "/invoices"} />
            {inv.status === "DRAFT" && can(actor, "invoice.createDraft") && <LinkButton variant="secondary" href={`/invoices/${inv.id}/edit`}>Edit</LinkButton>}
            {inv.status === "DRAFT" && can(actor, "invoice.submit") && (
              <ActionForm action={invoiceCommand} hidden={{ command: "submit", invoiceId: inv.id }}><Submit>Send for approval</Submit></ActionForm>
            )}
            {inv.status === "PENDING_APPROVAL" && canApprove && !isCreatorNonFounder && (
              <ActionForm action={invoiceCommand} hidden={{ command: "approve", invoiceId: inv.id }}>
                <ConfirmButton label="Approve & issue" variant="primary" confirmLabel="Issue it" question="Give it the next number and lock it?" />
              </ActionForm>
            )}
            {open && can(actor, "payment.record") && <LinkButton href={`/payments/new?clientId=${inv.clientId}&invoiceId=${inv.id}`}>Record payment</LinkButton>}
            {inv.documentType === "PROFORMA_INVOICE" && inv.status === "ISSUED" && can(actor, "invoice.createDraft") && (
              <ActionForm action={invoiceCommand} hidden={{ command: "convert", invoiceId: inv.id }}><Submit>Convert to tax invoice</Submit></ActionForm>
            )}
          </>
        }
      />

      {inv.status === "PENDING_APPROVAL" && isCreatorNonFounder && (
        <p className="rounded-lg border border-pending/30 bg-pending/5 px-4 py-3 text-sm">Waiting for approval. You created this invoice, so someone else (or the founder) must approve it.</p>
      )}
      {inv.status === "DRAFT" && lastRejection && (
        <p className="rounded-lg border border-negative/30 bg-negative/5 px-4 py-3 text-sm">
          Sent back by {names[lastRejection.approverId ?? ""] ?? "approver"}: <strong>{lastRejection.comments}</strong>
        </p>
      )}

      <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
        <div className="overflow-hidden rounded-lg border border-line bg-surface">
          <iframe src={pdfUrl} title="Invoice PDF" className="h-[1000px] w-full" />
        </div>

        <div className="space-y-6">
          <Card title="Amounts">
            <dl className="space-y-1.5 text-sm">
              <Row k="Taxable value" v={<Money value={inv.taxableAmount.toString()} />} />
              <Row k="GST" v={<Money value={inv.taxAmount.toString()} />} />
              <Row k="Total" v={<Money value={inv.totalAmount.toString()} className="font-semibold" />} />
              {receivable && inv.invoiceNumber && (
                <>
                  <Row k="Received" v={<Money value={inv.amountPaid.toString()} />} />
                  <Row k="Credit notes" v={<Money value={inv.amountCredited.toString()} />} />
                  <Row k="Balance due" v={<Money value={inv.balanceDue.toString()} className="font-semibold text-pending" />} />
                </>
              )}
            </dl>
            <p className="mt-3 text-xs text-ink-muted">
              Date {formatDate(inv.invoiceDate)}{inv.dueDate && inv.documentType !== "CREDIT_NOTE" && ` · due ${formatDate(inv.dueDate)}`}
              {inv.originalInvoice && <> · against <Link className="underline" href={`/invoices/${inv.originalInvoice.id}`}>{inv.originalInvoice.invoiceNumber}</Link></>}
            </p>
          </Card>

          {inv.allocations.length > 0 && (
            <Card title="Payments">
              <ul className="divide-y divide-line text-sm">
                {inv.allocations.map((a) => (
                  <li key={a.id} className="flex justify-between gap-2 py-2">
                    <span className={a.payment.status === "VOID" ? "text-ink-muted line-through" : ""}>
                      <Link href={`/payments/${a.payment.id}`} className="hover:text-brand-ink">{a.payment.receiptNumber}</Link>
                      <span className="text-xs text-ink-muted"> · {formatDate(a.payment.paymentDate)}</span>
                    </span>
                    <Money value={a.allocatedAmount.toString()} />
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {inv.adjustments.length > 0 && (
            <Card title="Credit / debit notes">
              <ul className="divide-y divide-line text-sm">
                {inv.adjustments.map((a) => (
                  <li key={a.id} className="flex justify-between gap-2 py-2">
                    <span><Link href={`/invoices/${a.id}`} className="hover:text-brand-ink">{a.invoiceNumber ?? "Draft"}</Link><span className="text-xs text-ink-muted"> · {a.reason ?? formatDate(a.invoiceDate)}</span></span>
                    <Money value={a.totalAmount.toString()} />
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {email && inv.status !== "CANCELLED" && (
            <Card title="Email to client">
              <p className="text-xs text-ink-muted">Copy this, attach the PDF and send it from your email. (Automatic sending comes later.)</p>
              <p className="mt-2 text-sm font-medium">{email.subject}</p>
              <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-canvas p-2 font-sans text-xs">{email.body}</pre>
              <div className="mt-2 flex flex-wrap gap-2">
                <CopyButton text={`${email.subject}\n\n${email.body}`} label="Copy email" />
                {inv.client.email && (
                  <a className={buttonClass.small} href={`mailto:${inv.client.email}?subject=${encodeURIComponent(email.subject)}&body=${encodeURIComponent(email.body)}`}>Open in mail app</a>
                )}
              </div>
            </Card>
          )}

          {pending && canApprove && !isCreatorNonFounder && (
            <Card title="Send back">
              <ActionForm action={invoiceCommand} hidden={{ command: "reject", invoiceId: inv.id }} inline={false}>
                <textarea name="comment" required rows={2} placeholder="What needs fixing?" className="w-full rounded-md border border-line px-3 py-2 text-sm" />
                <Submit variant="secondary">Send back to draft</Submit>
              </ActionForm>
            </Card>
          )}

          {open && inv.documentType !== "DEBIT_NOTE" && can(actor, "creditNote.create") && (
            <details className="rounded-lg border border-line bg-surface">
              <summary className="cursor-pointer px-5 py-3 text-sm font-medium">Issue a credit note…</summary>
              <div className="border-t border-line p-5">
                <ActionForm action={invoiceCommand} hidden={{ command: "creditNote", invoiceId: inv.id }} inline={false}>
                  <p className="text-xs text-ink-muted">Reduces what the client owes (discount, scope cut, billing error). GST is reversed at the invoice&apos;s rate. Max: {formatMoney(inv.balanceDue.toString())} incl. GST.</p>
                  <MoneyInput name="amount" required placeholder="Amount before GST, e.g. 10,000" className="w-full rounded-md border border-line px-3 py-2 text-sm" />
                  <input name="date" type="date" required defaultValue={todayISO()} className="w-full rounded-md border border-line px-3 py-2 text-sm" />
                  <input name="reason" required placeholder="Reason" className="w-full rounded-md border border-line px-3 py-2 text-sm" />
                  <ConfirmButton label="Issue credit note" confirmLabel="Issue" question="Issue a numbered credit note?" />
                </ActionForm>
              </div>
            </details>
          )}

          {inv.status === "DRAFT" && can(actor, "invoice.createDraft") && (
            <ActionForm action={invoiceCommand} hidden={{ command: "delete", invoiceId: inv.id }}>
              <ConfirmButton label="Delete draft" variant="danger" confirmLabel="Delete" question="Delete this draft?" />
            </ActionForm>
          )}
          {inv.invoiceNumber && inv.status !== "CANCELLED" && canApprove && inv.amountPaid.isZero() && inv.amountCredited.isZero() && inv.documentType !== "CREDIT_NOTE" && (
            <details className="rounded-lg border border-negative/20 bg-surface">
              <summary className="cursor-pointer px-5 py-3 text-sm font-medium text-negative">Cancel invoice…</summary>
              <div className="border-t border-line p-5">
                <ActionForm action={invoiceCommand} hidden={{ command: "cancel", invoiceId: inv.id }} inline={false}>
                  <p className="text-xs text-ink-muted">Only for invoices raised by mistake with nothing paid. The number stays used and is never reissued.</p>
                  <input name="reason" required placeholder="Reason" className="w-full rounded-md border border-line px-3 py-2 text-sm" />
                  <ConfirmButton label="Cancel invoice" variant="danger" confirmLabel="Yes, cancel" question="This cannot be undone." />
                </ActionForm>
              </div>
            </details>
          )}

          <Card title="History">
            <ul className="space-y-1 text-xs text-ink-muted">
              <li>Created by {names[inv.createdById] ?? "—"} on {formatDate(inv.createdAt)}</li>
              {approvals.slice().reverse().map((a) => (
                <li key={a.id}>
                  Sent for approval by {names[a.requestedById] ?? "—"}
                  {a.status !== "PENDING" && ` · ${a.status.toLowerCase()} by ${names[a.approverId ?? ""] ?? "—"}${a.comments ? ` (“${a.comments}”)` : ""}`}
                </li>
              ))}
              {inv.issuedAt && <li>Issued {formatDate(inv.issuedAt)}</li>}
              {inv.cancelledAt && <li className="text-negative">Cancelled {formatDate(inv.cancelledAt)}: {inv.reason}</li>}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return <div className="flex justify-between gap-3"><dt className="text-ink-muted">{k}</dt><dd className="text-right">{v}</dd></div>;
}
