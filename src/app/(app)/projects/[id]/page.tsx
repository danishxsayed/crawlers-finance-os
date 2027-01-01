import { MoneyInput } from "@/components/ui/MoneyInput";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/context";
import { can } from "@/lib/permissions";
import { getProject } from "@/modules/projects/project.service";
import { validateMilestonePlan } from "@/lib/financial/revenue";
import { formatMoney } from "@/lib/financial/money";
import { Card, formatDate, LinkButton, Money, PageHeader, Stat, StatusBadge, Table, td, tdRight, th, thRight
  , todayISO } from "@/components/ui";
import { ConfirmButton, Submit } from "@/components/ui/form";
import { CommandForm } from "@/components/projects/CommandForm";
import { CommissionCard, type CommissionView } from "@/components/projects/CommissionCard";
import { NO_COMMISSION } from "@/components/projects/CommissionFields";
import { prisma } from "@/lib/db/prisma";
import { agentOptions, commissionFormValues, commissionStatus, RULE_LABEL } from "@/modules/commissions/commission.service";
import { listDocuments } from "@/modules/documents/document.service";
import { BILLING_LABEL, milestoneBilling } from "@/lib/financial/milestone-billing";
import { ProjectDocuments } from "@/components/projects/ProjectDocuments";

export const dynamic = "force-dynamic";

const TYPE_LABEL: Record<string, string> = {
  WEBSITE_DEVELOPMENT: "Website Development", SOFTWARE_DEVELOPMENT: "Software Development", MOBILE_APP_DEVELOPMENT: "Mobile App Development",
  SAAS_DEVELOPMENT: "SaaS Development", SEO: "SEO", PERFORMANCE_MARKETING: "Performance Marketing", MAINTENANCE: "Maintenance",
  CONSULTING: "Consulting", OTHER: "Other",
};
const SOURCE_LABEL: Record<string, string> = {
  MILESTONE: "Milestone", ADVANCE_RELEASE: "Advance released", SERVICE_MONTH: "Service month", CANCELLATION: "Cancellation fee",
  ADJUSTMENT: "Adjustment", REVERSAL: "Reversal",
};

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor("project.view");
  const { id } = await params;
  const data = await getProject(actor, id);
  if (!data) notFound();
  const { project: p, summary: s, userName } = data;

  const canManage = can(actor, "project.manage");
  const canApprove = can(actor, "project.approve");
  const canComplete = can(actor, "milestone.markComplete");
  const canConfirm = can(actor, "milestone.confirm");
  const canInvoice = can(actor, "invoice.createDraft");
  const running = p.status === "ACTIVE" && !p.archivedAt;
  const nonRefundable = (await prisma.companySettings.findUnique({ where: { companyId: actor.companyId }, select: { nonRefundableAdvance: true } }))?.nonRefundableAdvance ?? true;
  const [cs, cInitial, agents, accounts] = canManage
    ? await Promise.all([
        commissionStatus(actor, p.id), commissionFormValues(actor, p.id), agentOptions(actor),
        prisma.financialAccount.findMany({ where: { companyId: actor.companyId, status: "ACTIVE" }, select: { id: true, accountName: true }, orderBy: { createdAt: "asc" } }),
      ])
    : [null, undefined, [], []];
  const commissionView: CommissionView | null = cs && {
    agentName: cs.agent.name, ruleLabel: cs.payoutRule === "STEPS" && cs.steps ? cs.steps.map((x) => `${x.atPercent}%→${x.payPercent}%`).join(", ") : RULE_LABEL[cs.payoutRule],
    clientPrice: cs.clientPrice.toFixed(2), ourPrice: cs.ourPrice.toFixed(2), commission: cs.commission.toFixed(2), received: cs.received.toFixed(2),
    paidPercent: cs.paidPercent.toFixed(0), due: cs.due.toFixed(2), paid: cs.paid.toFixed(2), waiting: cs.waiting.toFixed(2), available: cs.available.toFixed(2), remaining: cs.remaining.toFixed(2),
    payouts: cs.payouts.map((x) => ({
      id: x.id, number: x.expenseNumber ?? "Draft", date: formatDate(x.expenseDate), amount: x.amount.toFixed(2),
      status: x.approvalStatus === "REJECTED" ? "Rejected" : x.paymentStatus === "PAID" ? "Paid" : x.approvalStatus === "APPROVED" ? "Approved, not paid" : "Waiting for approval",
    })),
  };
  const plan = p.billingType === "MILESTONE"
    ? validateMilestonePlan(p.milestones.map((m) => ({ ...m, amount: m.amount.toString() })), s.revisedContractValue)
    : null;
  const pendingVariations = p.variations.filter((v) => v.status === "PENDING_APPROVAL");
  // Billed / paid / left per milestone (a milestone can be billed over several invoices)
  const billing = new Map(p.milestones.map((m) => [m.id, milestoneBilling(m.amount.toString(), m.invoiceItems)]));
  const docs = (await listDocuments(actor, "Project", p.id)).map((d) => ({
    id: d.id, fileName: d.fileName, category: d.category, sizeBytes: d.sizeBytes, mimeType: d.mimeType, uploadedByName: d.uploadedByName, uploadedOn: formatDate(d.createdAt),
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        back={{ href: "/projects", label: "Projects" }}
        title={<span className="flex flex-wrap items-center gap-2">{p.projectName} <StatusBadge status={p.status} />{p.archivedAt && <StatusBadge status="DRAFT" label="Archived" />}</span>}
        subtitle={
          <>
            {p.projectCode} · <Link href={`/clients/${p.clientId}`} className="hover:text-brand-ink">{p.client.clientName}</Link> · {TYPE_LABEL[p.projectType]}
            {p.billingType === "MONTHLY" && " · Monthly retainer"}
          </>
        }
        actions={
          <>
            {canInvoice && (p.status === "ACTIVE" || p.status === "ON_HOLD" || p.status === "COMPLETED") && <LinkButton variant="secondary" href={`/invoices?q=${encodeURIComponent(p.projectName)}`}>Invoices</LinkButton>}
            {canInvoice && p.billingType === "MONTHLY" && p.status === "ACTIVE" && <LinkButton variant="secondary" href={`/invoices/new?projectId=${p.id}`}>New invoice</LinkButton>}
            {canManage && !p.archivedAt && p.status !== "CANCELLED" && <LinkButton variant="secondary" href={`/projects/${p.id}/edit`}>{!p.archivedAt && p.status === "DRAFT" ? "Edit draft" : "Edit details"}</LinkButton>}
            {!p.archivedAt && p.status === "DRAFT" && canApprove && (
              <CommandForm command="activate" projectId={p.id}>
                <ConfirmButton label="Approve & activate" variant="primary" question="Lock the milestone plan and start the project?" />
              </CommandForm>
            )}
            {!p.archivedAt && p.status === "ACTIVE" && canManage && (
              <CommandForm command="status" projectId={p.id} hidden={{ to: "ON_HOLD" }}>
                <Submit variant="secondary">Put on hold</Submit>
              </CommandForm>
            )}
            {!p.archivedAt && p.status === "ON_HOLD" && canManage && (
              <CommandForm command="status" projectId={p.id} hidden={{ to: "ACTIVE" }}>
                <Submit variant="secondary">Resume</Submit>
              </CommandForm>
            )}
            {!p.archivedAt && p.status === "ACTIVE" && canManage && (
              <CommandForm command="status" projectId={p.id} hidden={{ to: "COMPLETED" }}>
                <ConfirmButton label="Mark project completed" question="All work delivered?" />
              </CommandForm>
            )}
            {!p.archivedAt && p.status === "COMPLETED" && canApprove && (
              <CommandForm command="status" projectId={p.id} hidden={{ to: "ACTIVE" }}>
                <ConfirmButton label="Reopen" question="Reopen this completed project?" />
              </CommandForm>
            )}
            {canManage && !p.archivedAt && (
              <CommandForm command="archive" projectId={p.id} hidden={{ archive: "1" }}>
                <ConfirmButton label="Archive" question="Hide this project from lists? Its invoices, payments and reports stay as they are." confirmLabel="Archive" />
              </CommandForm>
            )}
            {canManage && p.archivedAt && (
              <CommandForm command="archive" projectId={p.id} hidden={{ archive: "0" }}>
                <Submit variant="secondary">Restore from archive</Submit>
              </CommandForm>
            )}
          </>
        }
      />

      {p.archivedAt && (
        <div className="rounded-lg border border-line bg-canvas px-4 py-3 text-sm text-ink-muted">
          Archived on {formatDate(p.archivedAt)} — hidden from project lists and pickers. Restore it to work on it again.
        </div>
      )}

      {p.status === "DRAFT" && (
        <div className={`rounded-lg border px-4 py-3 text-sm ${plan && !plan.ok ? "border-pending/30 bg-pending/5" : "border-positive/30 bg-positive/5"}`}>
          {p.billingType === "MONTHLY" ? (
            <p>Draft. {canApprove ? "Approve & activate when the contract is signed." : "Waiting for the founder to approve and activate."}</p>
          ) : plan && !plan.ok ? (
            <>
              <p className="font-medium text-pending">Draft — fix the milestone plan before it can be activated:</p>
              <ul className="mt-1 list-disc pl-5 text-ink-muted">{plan.problems.map((x) => <li key={x}>{x}</li>)}</ul>
            </>
          ) : (
            <p>Draft — milestone plan adds up. {canApprove ? "Ready to approve & activate." : "Waiting for the founder to approve and activate."}</p>
          )}
        </div>
      )}

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <Stat label="Contract value" value={<Money value={s.revisedContractValue} />} hint={s.approvedVariations.isZero() ? "Original contract" : `Original ${formatMoney(s.originalContractValue)} ${s.approvedVariations.gt(0) ? "+" : "−"} ${formatMoney(s.approvedVariations.abs())}`} />
        <Stat label="Earned" value={<Money value={s.earned} />} hint={`${formatMoney(s.yetToEarn)} still to earn`} tone="positive" />
        <Stat label="Invoiced" value={<Money value={s.invoiced} />} hint="Bills sent" />
        <Stat label="Received" value={<Money value={s.received} />} hint="Incl. TDS deducted" />
        <Stat label="Client owes" value={<Money value={s.clientOwes} />} tone={s.clientOwes.gt(0) ? "pending" : undefined} />
        <Stat label="Advance held" value={<Money value={s.advanceHeld} />} hint="Paid before the work" />
      </section>

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          {p.billingType === "MILESTONE" ? (
            <Card title="Milestones" actions={<span className="text-xs text-ink-muted">PM marks complete → founder / finance manager confirms → revenue earned</span>}>
              <Table>
                <thead>
                  <tr><th className={th}>#</th><th className={th}>Milestone</th><th className={th}>Due</th><th className={thRight}>Amount</th><th className={th}>Work · Payment</th><th className={th}></th></tr>
                </thead>
                <tbody>
                  {p.milestones.map((m) => (
                    <tr key={m.id}>
                      <td className={td + " text-ink-muted"}>{m.sequence}</td>
                      <td className={td}>
                        <span className="font-medium">{m.milestoneName}</span>
                        {m.isBillingOnly && <span className="ml-2 rounded bg-canvas px-1.5 py-0.5 text-[11px] text-ink-muted">Advance</span>}
                        {m.isFinal && <span className="ml-2 rounded bg-brand/10 px-1.5 py-0.5 text-[11px] text-brand-ink">Final</span>}
                        {m.confirmedAt && <p className="text-xs text-ink-muted">Confirmed by {userName(m.confirmedById)} on {formatDate(m.confirmedAt)}</p>}
                        {!m.confirmedAt && m.completedAt && <p className="text-xs text-ink-muted">Completed by {userName(m.completedById)} on {formatDate(m.completedAt)}</p>}
                        {(() => {
                          const b = billing.get(m.id)!;
                          const canBill = p.status !== "DRAFT" && p.status !== "CANCELLED" && canInvoice && !b.fullyBilled;
                          return (
                            <>
                              {b.invoices.length > 0 && (
                                <p className="text-xs">
                                  Billed on{" "}
                                  {b.invoices.map((i, k) => (
                                    <span key={i.invoiceId}>
                                      {k > 0 && ", "}
                                      <Link href={`/invoices/${i.invoiceId}`} className="text-brand-ink underline">{i.invoiceNumber ?? "draft invoice"}</Link>
                                      {b.invoices.length > 1 && <span className="text-ink-muted"> ({formatMoney(i.billed)})</span>}
                                    </span>
                                  ))}
                                </p>
                              )}
                              {canBill && (
                                <p className="text-xs">
                                  <Link href={`/invoices/new?projectId=${p.id}&milestoneId=${m.id}`} className="text-brand-ink underline">
                                    {b.invoices.length ? `Bill the remaining ${formatMoney(b.toBill)}` : "Create invoice"}
                                  </Link>
                                </p>
                              )}
                            </>
                          );
                        })()}
                      </td>
                      <td className={td}>{formatDate(m.dueDate)}</td>
                      <td className={tdRight}>
                        <Money value={m.amount.toString()} />
                        {m.percentage && <p className="text-xs text-ink-muted">{Number(m.percentage.toString())}% of contract</p>}
                      </td>
                      <td className={td}>
                        <div className="flex flex-col items-start gap-1">
                          {/* Work: is the work done and confirmed (= revenue earned)? */}
                          <StatusBadge
                            status={m.status}
                            label={m.status === "COMPLETED" ? "Awaiting confirmation" : m.status === "CONFIRMED" ? "Earned" : m.isBillingOnly ? (nonRefundable ? "Earned when paid" : "Held till final delivery") : "Work pending"}
                          />
                          {/* Payment: has it been billed / paid? */}
                          {(() => {
                            const b = billing.get(m.id)!;
                            if (b.state === "NOT_BILLED" || b.state === "NOT_ISSUED") return <span className="text-xs text-ink-muted">{BILLING_LABEL[b.state]}</span>;
                            const badge = { PAID: "PAID", PART_PAID: "PARTIALLY_PAID", OVERDUE: "OVERDUE", PART_BILLED: "ISSUED", BILLED_UNPAID: "ISSUED" }[b.state];
                            return (
                              <>
                                <StatusBadge status={badge} label={BILLING_LABEL[b.state]} />
                                {b.state !== "PAID" && (
                                  <span className="text-[11px] leading-snug text-ink-muted">
                                    Paid {formatMoney(b.paid)} of {formatMoney(b.amount)}
                                    {b.dueOnInvoices.gt(0.01) && <><br />{formatMoney(b.dueOnInvoices)} due on invoice</>}
                                    {b.toBill.gt(0.01) && <><br />{formatMoney(b.toBill)} not billed yet</>}
                                  </span>
                                )}
                              </>
                            );
                          })()}
                        </div>
                      </td>
                      <td className={td}>
                        {running && m.isBillingOnly && m.status === "PENDING" && (
                          nonRefundable && billing.get(m.id)!.fullyPaid && canConfirm ? (
                            <CommandForm command="earnAdvance" projectId={p.id}>
                              <Submit variant="small">Earn advance now</Submit>
                            </CommandForm>
                          ) : (
                            <span className="text-xs text-ink-muted">{nonRefundable ? "Earned once the client pays (non-refundable)" : "Earned with final delivery"}</span>
                          )
                        )}
                        {running && !m.isBillingOnly && m.status === "PENDING" && canComplete && (
                          <CommandForm command="markComplete" projectId={p.id} hidden={{ milestoneId: m.id }}>
                            <Submit variant="small">Mark complete</Submit>
                          </CommandForm>
                        )}
                        {running && m.status === "COMPLETED" && canConfirm && (
                          <CommandForm command="confirm" projectId={p.id} hidden={{ milestoneId: m.id }}>
                            <ConfirmButton label="Confirm & earn" variant="small" confirmLabel="Confirm" question={`Earn ${formatMoney(m.amount.toString())}${m.isFinal ? " + advance" : ""}? Finished on`}>
                              <input type="date" name="date" defaultValue={todayISO()} max={todayISO()} className="rounded border border-line px-1.5 py-0.5 text-xs" />
                            </ConfirmButton>
                          </CommandForm>
                        )}
                      </td>
                    </tr>
                  ))}
                  {p.milestones.length === 0 && (
                    <tr><td className={td + " text-ink-muted"} colSpan={6}>No milestones yet. Edit the draft to add them.</td></tr>
                  )}
                </tbody>
              </Table>
            </Card>
          ) : (
            <Card title="Monthly revenue">
              <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                <p>
                  Monthly fee <strong><Money value={p.monthlyFee?.toString() ?? 0} /></strong> · {p.revenueEntries.filter((e) => e.source === "SERVICE_MONTH").length} month(s) earned so far
                </p>
                {running && canConfirm && (
                  <CommandForm command="recogniseMonths" projectId={p.id}>
                    <Submit variant="secondary">Record finished months</Submit>
                  </CommandForm>
                )}
              </div>
              <p className="mt-2 text-xs text-ink-muted">Each month is earned on its last day. Running this again never double-counts.</p>
            </Card>
          )}

          <Card title="Contract variations" actions={pendingVariations.length > 0 && <span className="text-xs text-pending">{pendingVariations.length} waiting for founder</span>}>
            {p.variations.length > 0 && (
              <div className="mb-4">
                <Table>
                  <thead><tr><th className={th}>#</th><th className={th}>Change</th><th className={thRight}>Amount</th><th className={th}>Work · Payment</th><th className={th}></th></tr></thead>
                  <tbody>
                    {p.variations.map((v) => (
                      <tr key={v.id}>
                        <td className={td + " text-ink-muted"}>{v.variationNumber}</td>
                        <td className={td}>{v.description}{v.approvedAt && <p className="text-xs text-ink-muted">{v.status === "APPROVED" ? "Approved" : "Rejected"} by {userName(v.approvedById)} on {formatDate(v.approvedAt)}</p>}</td>
                        <td className={tdRight}><Money value={v.amount.toString()} tone="auto" /></td>
                        <td className={td}><StatusBadge status={v.status} /></td>
                        <td className={td}>
                          {v.status === "PENDING_APPROVAL" && canApprove && (
                            <span className="flex gap-2">
                              <CommandForm command="decideVariation" projectId={p.id} hidden={{ variationId: v.id, decision: "approve" }}>
                                <Submit variant="small">Approve</Submit>
                              </CommandForm>
                              <CommandForm command="decideVariation" projectId={p.id} hidden={{ variationId: v.id, decision: "reject" }}>
                                <Submit variant="small">Reject</Submit>
                              </CommandForm>
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </div>
            )}
            {(p.status === "ACTIVE" || p.status === "ON_HOLD") && canManage ? (
              <CommandForm command="addVariation" projectId={p.id} className="w-full">
                <input name="description" placeholder="What changed? e.g. Admin panel added" required className="min-w-[220px] flex-1 rounded-md border border-line px-3 py-2 text-sm" />
                <MoneyInput allowNegative name="amount" placeholder="50,000 or -20,000" required className="w-40 rounded-md border border-line px-3 py-2 text-right text-sm" />
                <Submit variant="secondary">Request variation</Submit>
              </CommandForm>
            ) : (
              p.variations.length === 0 && <p className="text-sm text-ink-muted">Scope changes after activation are recorded here and need founder approval.</p>
            )}
            <p className="mt-2 text-xs text-ink-muted">Only approved variations change the contract value. An increase adds a new milestone; a reduction comes off the final milestone.</p>
          </Card>

          <Card title="Earned revenue ledger">
            {p.revenueEntries.length === 0 ? (
              <p className="text-sm text-ink-muted">Nothing earned yet.</p>
            ) : (
              <Table>
                <thead><tr><th className={th}>Earned on</th><th className={th}>Type</th><th className={th}>Note</th><th className={thRight}>Amount</th></tr></thead>
                <tbody>
                  {p.revenueEntries.map((e) => (
                    <tr key={e.id}>
                      <td className={td}>{formatDate(e.earnedOn)}</td>
                      <td className={td}>{SOURCE_LABEL[e.source]}</td>
                      <td className={td + " text-ink-muted"}>{e.note}</td>
                      <td className={tdRight}><Money value={e.amountBase.toString()} /></td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          <ProjectDocuments projectId={p.id} docs={docs} canManage={canManage && !p.archivedAt} />
          {canManage && (cs || (p.status !== "CANCELLED" && p.status !== "COMPLETED")) && (
            <CommissionCard
              projectId={p.id} view={commissionView} initial={cInitial ?? NO_COMMISSION} agents={agents} accounts={accounts}
              isFounder={actor.role === "FOUNDER"} today={todayISO()} clientPrice={s.revisedContractValue.toFixed(2)}
            />
          )}
          <Card title="Profit">
            <dl className="space-y-2 text-sm">
              <Row k="Estimated cost" v={<Money value={s.estimatedCost} />} />
              <Row k="Estimated profit" v={s.estimatedProfit ? <Money value={s.estimatedProfit} tone="auto" /> : "—"} />
              <Row k="Estimated margin" v={s.estimatedMargin ? `${s.estimatedMargin.toFixed(1)}%` : "—"} />
              <hr className="border-line" />
              <Row k="Actual costs" v={<Money value={s.costs} />} />
              <Row k="Actual profit" v={<Money value={s.actualProfit} tone="auto" />} />
              <Row k="Actual margin" v={s.profitMargin ? `${s.profitMargin.toFixed(1)}%` : "—"} />
            </dl>
            <p className="mt-3 text-xs text-ink-muted">Actual profit = earned revenue − approved expenses allocated to this project (before GST).</p>
            {can(actor, "expense.record") && p.status !== "CANCELLED" && <Link href={`/expenses/new?projectId=${p.id}`} className="mt-2 inline-block text-xs text-brand-ink underline">+ Add expense for this project</Link>}
            {can(actor, "expense.view") && <Link href={`/expenses?q=&projectId=${p.id}`} className="ml-3 mt-2 inline-block text-xs text-brand-ink underline">View expenses</Link>}
          </Card>

          <Card title="Details">
            <dl className="space-y-2 text-sm">
              <Row k="Project manager" v={userName(p.projectManagerId)} />
              <Row k="Start" v={formatDate(p.startDate)} />
              <Row k={p.billingType === "MONTHLY" ? "Contract end" : "Expected completion"} v={formatDate(p.expectedCompletionDate)} />
              <Row k="Approved by" v={p.approvedAt ? `${userName(p.approvedById)}, ${formatDate(p.approvedAt)}` : "—"} />
            </dl>
            {p.description && <p className="mt-3 whitespace-pre-line text-sm">{p.description}</p>}
            {p.internalNotes && <p className="mt-3 whitespace-pre-line rounded bg-canvas p-2 text-xs text-ink-muted">{p.internalNotes}</p>}
          </Card>

          {canApprove && (p.status === "ACTIVE" || p.status === "ON_HOLD" || p.status === "DRAFT") && (
            <details className="rounded-lg border border-negative/20 bg-surface">
              <summary className="cursor-pointer px-5 py-3 text-sm font-medium text-negative">Cancel project…</summary>
              <div className="border-t border-line p-5">
                <CommandForm command="cancel" projectId={p.id} inline={false}>
                  <p className="text-sm">Confirmed milestones stay earned. Any advance not yet earned ({formatMoney(s.advanceHeld)}):</p>
                  <label className="flex items-center gap-2 text-sm"><input type="radio" name="decision" value="REFUND" defaultChecked className="accent-[#f5016c]" /> Refund it to the client</label>
                  <label className="flex items-center gap-2 text-sm"><input type="radio" name="decision" value="KEEP" className="accent-[#f5016c]" /> Keep it as a cancellation fee (counts as earned)</label>
                  <textarea name="reason" required placeholder="Reason" rows={2} className="w-full rounded-md border border-line px-3 py-2 text-sm" />
                  <ConfirmButton label="Cancel project" variant="danger" confirmLabel="Yes, cancel it" question="This cannot be undone." />
                </CommandForm>
              </div>
            </details>
          )}
        </div>
      </div>
    </div>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-ink-muted">{k}</dt>
      <dd className="text-right font-medium">{v}</dd>
    </div>
  );
}

