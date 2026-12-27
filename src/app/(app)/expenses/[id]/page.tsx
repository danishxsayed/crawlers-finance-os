import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db/prisma";
import { requireActor } from "@/lib/auth/context";
import { can } from "@/lib/permissions";
import { getExpense } from "@/modules/expenses/expense.service";
import { METHODS } from "@/modules/payments/payment.service";
import { Card, formatDate, LinkButton, Money, PageHeader, todayISO } from "@/components/ui";
import { ConfirmButton, Submit } from "@/components/ui/form";
import { ActionForm } from "@/components/ui/ActionForm";
import { expenseBadge } from "@/components/expenses/badge";
import { expenseCommand } from "../actions";

export const dynamic = "force-dynamic";

export default async function ExpensePage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor("expense.view");
  const { id } = await params;
  const r = await getExpense(actor, id);
  if (!r) notFound();
  const { expense: e, approvals, documents, names } = r;
  const pending = approvals.find((a) => a.status === "PENDING");
  const lastReject = approvals.find((a) => a.status === "REJECTED");
  const total = e.amount.plus(e.taxAmount);
  const canDecide = pending && can(actor, "expense.approve") && (pending.requiredRole !== "FOUNDER" || actor.role === "FOUNDER") && (e.createdById !== actor.userId || actor.role === "FOUNDER");
  const accounts = e.approvalStatus === "APPROVED" && e.paymentStatus === "UNPAID"
    ? await prisma.financialAccount.findMany({ where: { companyId: actor.companyId, status: "ACTIVE" }, orderBy: { createdAt: "asc" } })
    : [];
  const editable = ["DRAFT", "REJECTED"].includes(e.approvalStatus);

  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader
        back={{ href: "/expenses", label: "Expenses" }}
        title={<span className="flex flex-wrap items-center gap-2">{e.description} {expenseBadge(e)}</span>}
        subtitle={<>{e.expenseNumber ?? "Draft"} · {e.category.name}{e.vendor && ` · ${e.vendor.name}`} · {formatDate(e.expenseDate)}</>}
        actions={
          <>
            {editable && can(actor, "expense.record") && <LinkButton variant="secondary" href={`/expenses/${e.id}/edit`}>Edit</LinkButton>}
            {editable && can(actor, "expense.record") && (
              <ActionForm action={expenseCommand} hidden={{ command: "submit", expenseId: e.id }}><Submit>Send for approval</Submit></ActionForm>
            )}
          </>
        }
      />
      {e.approvalStatus === "REJECTED" && lastReject && (
        <p className="rounded-lg border border-negative/30 bg-negative/5 px-4 py-3 text-sm">Rejected by {names[lastReject.approverId ?? ""] ?? "approver"}: <strong>{lastReject.comments}</strong>. Edit and send again.</p>
      )}
      {pending && !canDecide && (
        <p className="rounded-lg border border-pending/30 bg-pending/5 px-4 py-3 text-sm">Waiting for {pending.requiredRole === "FOUNDER" ? "the founder" : "a finance manager"} to approve.</p>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          <Card title="Amounts">
            <dl className="grid gap-3 text-sm sm:grid-cols-3">
              <div><dt className="text-ink-muted">Cost (before GST)</dt><dd className="text-lg font-semibold"><Money value={e.amount.toString()} /></dd></div>
              <div><dt className="text-ink-muted">GST on bill</dt><dd className="text-lg font-semibold"><Money value={e.taxAmount.toString()} /></dd></div>
              <div><dt className="text-ink-muted">Total paid / to pay</dt><dd className="text-lg font-semibold"><Money value={total.toString()} /></dd></div>
            </dl>
            {e.billNumber && <p className="mt-3 text-sm text-ink-muted">Bill no. {e.billNumber}</p>}
            {e.notes && <p className="mt-2 whitespace-pre-line text-sm">{e.notes}</p>}
          </Card>

          <Card title="Cost goes to">
            <ul className="divide-y divide-line text-sm">
              {e.allocations.map((a) => (
                <li key={a.id} className="flex justify-between py-2">
                  <span>{a.project ? <Link href={`/projects/${a.project.id}`} className="hover:text-brand-ink">{a.project.projectName}</Link> : "Company overhead"}
                    {a.allocationPercentage && <span className="text-ink-muted"> · {Number(a.allocationPercentage.toString())}%</span>}</span>
                  <Money value={a.allocationAmount.toString()} />
                </li>
              ))}
            </ul>
          </Card>

          <Card title="Bills & receipts">
            {documents.length === 0 ? <p className="text-sm text-ink-muted">Nothing attached yet.</p> : (
              <ul className="space-y-1 text-sm">
                {documents.map((d) => (
                  <li key={d.id}><a href={`/api/documents/${d.id}`} target="_blank" rel="noreferrer" className="text-brand-ink underline">{d.fileName}</a> <span className="text-xs text-ink-muted">({Math.round(d.sizeBytes / 1024)} KB)</span></li>
                ))}
              </ul>
            )}
            {can(actor, "expense.record") && (
              <ActionForm action={expenseCommand} hidden={{ command: "upload", expenseId: e.id }} className="mt-3">
                <input type="file" name="file" required accept="application/pdf,image/png,image/jpeg,image/webp" className="text-sm file:mr-3 file:rounded-md file:border file:border-line file:bg-surface file:px-3 file:py-1.5" />
                <Submit variant="small">Attach</Submit>
              </ActionForm>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          {canDecide && (
            <Card title="Approve this expense">
              <ActionForm action={expenseCommand} hidden={{ command: "approve", expenseId: e.id }}><Submit>Approve</Submit></ActionForm>
              <ActionForm action={expenseCommand} hidden={{ command: "reject", expenseId: e.id }} inline={false} className="mt-4">
                <textarea name="comment" required rows={2} placeholder="Reason for rejecting" className="w-full rounded-md border border-line px-3 py-2 text-sm" />
                <Submit variant="danger">Reject</Submit>
              </ActionForm>
            </Card>
          )}

          {e.approvalStatus === "APPROVED" && e.paymentStatus === "UNPAID" && can(actor, "expense.record") && (
            <Card title="Record the payment">
              <ActionForm action={expenseCommand} hidden={{ command: "pay", expenseId: e.id }} inline={false}>
                <label className="block text-sm">Paid on<input type="date" name="paidOn" required defaultValue={todayISO()} max={todayISO()} className="mt-1 w-full rounded-md border border-line px-3 py-2" /></label>
                <label className="block text-sm">From account
                  <select name="financialAccountId" className="mt-1 w-full rounded-md border border-line px-3 py-2">{accounts.map((a) => <option key={a.id} value={a.id}>{a.accountName}</option>)}</select>
                </label>
                <label className="block text-sm">Method
                  <select name="paymentMethod" className="mt-1 w-full rounded-md border border-line px-3 py-2">{METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select>
                </label>
                <input name="reference" placeholder="UTR / reference (optional)" className="w-full rounded-md border border-line px-3 py-2 text-sm" />
                <ConfirmButton label={`Mark ${new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(total.toNumber())} paid`} variant="primary" confirmLabel="Record" question="Money left the account?" />
              </ActionForm>
            </Card>
          )}

          {e.paymentStatus === "PAID" && (
            <Card title="Payment">
              {e.transactions.map((t) => (
                <p key={t.id} className="text-sm">Paid <Money value={t.amount.toString()} /> on {formatDate(t.transactionDate)} from {t.financialAccount.accountName}{t.reference && ` (ref ${t.reference})`}</p>
              ))}
            </Card>
          )}

          <Card title="History">
            <ul className="space-y-1 text-xs text-ink-muted">
              <li>Recorded by {names[e.createdById] ?? "—"} on {formatDate(e.createdAt)}</li>
              {approvals.slice().reverse().map((a) => (
                <li key={a.id}>Sent for {a.requiredRole === "FOUNDER" ? "founder" : "finance manager"} approval by {names[a.requestedById] ?? "—"}
                  {a.status !== "PENDING" && ` · ${a.status.toLowerCase()} by ${names[a.approverId ?? ""] ?? "—"}${a.comments ? ` (“${a.comments}”)` : ""}`}</li>
              ))}
            </ul>
          </Card>

          {editable && !e.expenseNumber && can(actor, "expense.record") && (
            <ActionForm action={expenseCommand} hidden={{ command: "delete", expenseId: e.id }}>
              <ConfirmButton label="Delete draft" variant="danger" confirmLabel="Delete" question="Delete this draft?" />
            </ActionForm>
          )}
        </div>
      </div>
    </div>
  );
}
