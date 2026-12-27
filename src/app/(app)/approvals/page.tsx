import Link from "next/link";
import { prisma } from "@/lib/db/prisma";
import { requireActor } from "@/lib/auth/context";
import { can } from "@/lib/permissions";
import { DOC_LABEL } from "@/modules/invoices/invoice.service";
import { Card, EmptyState, formatDate, Money, PageHeader } from "@/components/ui";
import { ConfirmButton, Submit } from "@/components/ui/form";
import { ActionForm } from "@/components/ui/ActionForm";
import { CommandForm } from "@/components/projects/CommandForm";
import { invoiceCommand } from "../invoices/actions";
import { expenseCommand } from "../expenses/actions";

export const dynamic = "force-dynamic";

export default async function ApprovalsPage() {
  const actor = await requireActor("approval.view");
  const [invoices, variations, milestones, expenses] = await Promise.all([
    can(actor, "invoice.approve")
      ? prisma.invoice.findMany({ where: { companyId: actor.companyId, status: "PENDING_APPROVAL" }, include: { client: { select: { clientName: true } } }, orderBy: { updatedAt: "asc" } })
      : [],
    can(actor, "project.approve")
      ? prisma.projectVariation.findMany({ where: { companyId: actor.companyId, status: "PENDING_APPROVAL" }, include: { project: { select: { id: true, projectName: true } } } })
      : [],
    can(actor, "milestone.confirm")
      ? prisma.projectMilestone.findMany({ where: { companyId: actor.companyId, status: "COMPLETED", project: { status: "ACTIVE" } }, include: { project: { select: { id: true, projectName: true } } } })
      : [],
    can(actor, "expense.approve")
      ? prisma.expense.findMany({
          where: { companyId: actor.companyId, approvalStatus: "PENDING_APPROVAL", ...(can(actor, "restricted.view") ? {} : { category: { isRestricted: false } }) },
          include: { category: { select: { name: true } }, vendor: { select: { name: true } } },
          orderBy: { expenseDate: "asc" },
        })
      : [],
  ]);
  const expenseApprovals = expenses.length
    ? await prisma.approval.findMany({ where: { entityType: "EXPENSE", status: "PENDING", entityId: { in: expenses.map((e) => e.id) } } })
    : [];
  const nothing = invoices.length + variations.length + milestones.length + expenses.length === 0;

  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader title="Approvals" subtitle="Everything waiting for you in one place" />
      {nothing && <EmptyState title="Nothing waiting 🎉" body="Invoices and expenses sent for approval, contract variations and finished milestones show up here." />}

      {invoices.length > 0 && (
        <Card title={`Invoices to approve (${invoices.length})`}>
          <ul className="divide-y divide-line">
            {invoices.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <span>
                  <Link href={`/invoices/${i.id}`} className="font-medium hover:text-brand-ink">{DOC_LABEL[i.documentType]} for {i.client.clientName}</Link>
                  <span className="text-ink-muted"> · dated {formatDate(i.invoiceDate)}</span>
                </span>
                <span className="flex items-center gap-3">
                  <Money value={i.totalAmount.toString()} className="font-medium" />
                  {i.createdById === actor.userId && actor.role !== "FOUNDER" ? (
                    <span className="text-xs text-ink-muted">Yours — needs someone else</span>
                  ) : (
                    <ActionForm action={invoiceCommand} hidden={{ command: "approve", invoiceId: i.id }}>
                      <ConfirmButton label="Approve & issue" variant="small" confirmLabel="Issue" question="Issue now?" />
                    </ActionForm>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {expenses.length > 0 && (
        <Card title={`Expenses to approve (${expenses.length})`}>
          <ul className="divide-y divide-line">
            {expenses.map((e) => {
              const ap = expenseApprovals.find((a) => a.entityId === e.id);
              const founderOnly = ap?.requiredRole === "FOUNDER" && actor.role !== "FOUNDER";
              const own = e.createdById === actor.userId && actor.role !== "FOUNDER";
              return (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                  <span>
                    <Link href={`/expenses/${e.id}`} className="font-medium hover:text-brand-ink">{e.description}</Link>
                    <span className="text-ink-muted"> · {e.category.name}{e.vendor && ` · ${e.vendor.name}`} · {formatDate(e.expenseDate)}</span>
                  </span>
                  <span className="flex items-center gap-3">
                    <Money value={e.amount.plus(e.taxAmount).toString()} className="font-medium" />
                    {founderOnly ? <span className="text-xs text-ink-muted">Needs the founder</span> : own ? <span className="text-xs text-ink-muted">Yours — needs someone else</span> : (
                      <ActionForm action={expenseCommand} hidden={{ command: "approve", expenseId: e.id }}><Submit variant="small">Approve</Submit></ActionForm>
                    )}
                    <Link href={`/expenses/${e.id}`} className="text-xs text-brand-ink underline">Review</Link>
                  </span>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {variations.length > 0 && (
        <Card title={`Contract variations (${variations.length})`}>
          <ul className="divide-y divide-line">
            {variations.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <span><Link href={`/projects/${v.project.id}`} className="font-medium hover:text-brand-ink">{v.project.projectName}</Link><span className="text-ink-muted"> · {v.description}</span></span>
                <span className="flex items-center gap-2">
                  <Money value={v.amount.toString()} tone="auto" className="font-medium" />
                  <CommandForm command="decideVariation" projectId={v.project.id} hidden={{ variationId: v.id, decision: "approve" }}><Submit variant="small">Approve</Submit></CommandForm>
                  <CommandForm command="decideVariation" projectId={v.project.id} hidden={{ variationId: v.id, decision: "reject" }}><Submit variant="small">Reject</Submit></CommandForm>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {milestones.length > 0 && (
        <Card title={`Milestones to confirm (${milestones.length})`}>
          <ul className="divide-y divide-line">
            {milestones.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <span><Link href={`/projects/${m.project.id}`} className="font-medium hover:text-brand-ink">{m.project.projectName}</Link><span className="text-ink-muted"> · {m.milestoneName} · done {formatDate(m.completedAt)}</span></span>
                <span className="flex items-center gap-2"><Money value={m.amount.toString()} /><Link href={`/projects/${m.project.id}`} className="text-xs text-brand-ink underline">Review & confirm</Link></span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
