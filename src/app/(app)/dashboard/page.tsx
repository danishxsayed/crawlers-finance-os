import { requireActor } from "@/lib/auth/context";
import { formatMoney } from "@/lib/financial/money";
import { Suspense } from "react";
import { dashboardKpis, expenseBreakdown, monthlySeries, monthsIn, projectProfitability, recentTransactions, resolvePeriod } from "@/modules/reports/report.service";
import { TX_LABEL } from "@/modules/transactions/transaction.service";
import { CashFlowChart, ExpenseChart, ProfitChart, RevenueCashChart } from "@/components/charts/Charts";
import { PeriodFilter } from "@/components/charts/PeriodFilter";
import { KpiCard } from "@/components/shared/KpiCard";
import Link from "next/link";
import { prisma } from "@/lib/db/prisma";
import { can } from "@/lib/permissions";
import { Card, Money, formatDate, Table, td, tdRight, th, thRight } from "@/components/ui";
import { refreshOverdue, RECEIVABLE_TYPES } from "@/modules/invoices/invoice.service";
import { daysOverdue } from "@/lib/financial/allocation";
import { sum } from "@/lib/financial/money";

export const dynamic = "force-dynamic";

export default async function DashboardPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await requireActor("dashboard.view");
  const sp = await searchParams;
  const company = await prisma.company.findUniqueOrThrow({ where: { id: actor.companyId }, select: { financialYearStartMonth: true } });
  const period = resolvePeriod(sp.p, sp.from, sp.to, company.financialYearStartMonth);
  const range = period.range;
  // Trend charts need a few months to mean anything: short periods show the 6 months ending with it.
  const trend = monthsIn(range).length < 3 ? { from: new Date(Date.UTC(range.to.getUTCFullYear(), range.to.getUTCMonth() - 5, 1)), to: range.to } : range;
  const full = can(actor, "dashboard.viewFull");
  await refreshOverdue(actor.companyId);
  const today = new Date();
  const [k, series, prof, exp, recent, toConfirm, openInvoices] = await Promise.all([
    dashboardKpis(actor, range),
    monthlySeries(actor, trend),
    projectProfitability(actor, range),
    expenseBreakdown(actor, range),
    can(actor, "transaction.view") ? recentTransactions(actor, 8) : Promise.resolve([]),
    can(actor, "milestone.confirm")
      ? prisma.projectMilestone.findMany({
          where: { companyId: actor.companyId, status: "COMPLETED", project: { status: "ACTIVE" } },
          include: { project: { select: { id: true, projectName: true, client: { select: { clientName: true } } } } },
          orderBy: { completedAt: "asc" },
          take: 10,
        })
      : Promise.resolve([]),
    can(actor, "invoice.view")
      ? prisma.invoice.findMany({
          where: { companyId: actor.companyId, documentType: { in: RECEIVABLE_TYPES }, status: { in: ["ISSUED", "PARTIALLY_PAID", "OVERDUE"] } },
          include: { client: { select: { clientName: true } }, project: { select: { projectName: true } } },
          orderBy: [{ dueDate: "asc" }],
          take: 50,
        })
      : Promise.resolve([]),
  ]);
  const dueWithin = (days: number) =>
    sum(openInvoices.filter((i) => i.dueDate && i.status !== "OVERDUE" && i.dueDate.getTime() - today.getTime() <= days * 86_400_000).map((i) => i.balanceDue.toString()));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Dashboard</h1>
          <p className="text-sm text-ink-muted">{period.label} · {range.from.toISOString().slice(0, 10)} to {range.to.toISOString().slice(0, 10)}</p>
        </div>
        <Suspense><PeriodFilter value={period.key} from={sp.from} to={sp.to} /></Suspense>
      </div>

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="Contract value" value={formatMoney(k.contractValue)} hint="Live projects, incl. approved variations" />
        <KpiCard label="Revenue earned" value={formatMoney(k.revenueEarned)} hint="Work finished & confirmed in period" tone="positive" />
        <KpiCard label="Money received" value={formatMoney(k.moneyReceived)} hint="Cash that reached the bank in period" />
        <KpiCard label="Pending payments" value={formatMoney(k.pendingPayments)} hint="Clients owe us today" tone="pending" />
        <KpiCard label="Total expenses" value={formatMoney(k.totalExpenses)} hint="Approved, before GST, in period" />
        <KpiCard label="Net cash movement" value={formatMoney(k.netCashMovement)} hint="Money in − money out (excl. transfers)" tone={k.netCashMovement.isNegative() ? "negative" : "positive"} />
        {full && (
          <KpiCard label="Project profit" value={formatMoney(k.actualProjectProfit)} hint="Earned − direct project costs in period" tone={k.actualProjectProfit.isNegative() ? "negative" : "positive"} />
        )}
      </section>

      <section className="grid gap-4 xl:grid-cols-2">
        <Card title="Earned vs received" actions={<span className="text-xs text-ink-muted">{trend === range ? "monthly" : "last 6 months"}</span>}>
          <RevenueCashChart data={series.map((m) => ({ label: m.label, earned: m.earned.toNumber(), received: m.received.toNumber(), outstanding: m.outstanding.toNumber() }))} />
        </Card>
        <Card title="Cash flow" actions={<span className="text-xs text-ink-muted">{trend === range ? "monthly" : "last 6 months"}</span>}>
          <CashFlowChart data={series.map((m) => ({ label: m.label, cashIn: m.cashIn.toNumber(), cashOut: m.cashOut.toNumber() }))} />
        </Card>
        {full && (
          <Card title="Project profitability" actions={<Link href="/reports?r=profitability" className="text-xs text-brand-ink underline">Full report</Link>}>
            {prof.rows.filter((r) => !r.earned.isZero() || !r.directCosts.isZero()).length === 0 ? (
              <p className="text-sm text-ink-muted">No revenue or project costs in this period yet.</p>
            ) : (
              <ProfitChart data={prof.rows.filter((r) => !r.earned.isZero() || !r.directCosts.isZero()).slice(0, 8).map((r) => ({ name: r.projectName, earned: r.earned.toNumber(), costs: r.directCosts.plus(r.allocatedOverhead).toNumber(), profit: r.netProfit.toNumber() }))} />
            )}
          </Card>
        )}
        <Card title="Where the money went" actions={<Link href="/reports?r=expenses" className="text-xs text-brand-ink underline">Expense report</Link>}>
          {exp.rows.length === 0 ? <p className="text-sm text-ink-muted">No approved expenses in this period.</p> : (
            <ExpenseChart data={exp.rows.slice(0, 10).map((r) => ({ category: r.category, amount: r.amount.toNumber() }))} />
          )}
        </Card>
      </section>

      {toConfirm.length > 0 && (
        <Card title={`Waiting for your confirmation (${toConfirm.length})`} actions={<span className="text-xs text-ink-muted">Confirming earns the revenue</span>}>
          <ul className="divide-y divide-line text-sm">
            {toConfirm.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  <Link href={`/projects/${m.project.id}`} className="font-medium hover:text-brand-ink">{m.project.projectName}</Link>
                  <span className="text-ink-muted"> · {m.milestoneName} · {m.project.client.clientName} · done {formatDate(m.completedAt)}</span>
                </span>
                <Money value={m.amount.toString()} className="font-medium" />
              </li>
            ))}
          </ul>
        </Card>
      )}

      {openInvoices.length > 0 && (
        <Card title="Pending invoices" actions={<Link href="/invoices?f=unpaid" className="text-xs text-brand-ink underline">All unpaid</Link>}>
          <div className="mb-4 grid gap-3 text-sm sm:grid-cols-3">
            {[7, 15, 30].map((d) => (
              <div key={d} className="rounded-md bg-canvas px-3 py-2">
                <p className="text-xs text-ink-muted">Due in next {d} days</p>
                <Money value={dueWithin(d)} className="font-semibold" />
              </div>
            ))}
          </div>
          <Table>
            <thead><tr><th className={th}>Invoice</th><th className={th}>Client</th><th className={th}>Due</th><th className={thRight}>Pending</th><th className={thRight}>Days overdue</th></tr></thead>
            <tbody>
              {openInvoices.slice(0, 8).map((i) => (
                <tr key={i.id}>
                  <td className={td}><Link href={`/invoices/${i.id}`} className="font-medium hover:text-brand-ink">{i.invoiceNumber}</Link></td>
                  <td className={td}>{i.client.clientName}{i.project && <p className="text-xs text-ink-muted">{i.project.projectName}</p>}</td>
                  <td className={td}>{formatDate(i.dueDate)}</td>
                  <td className={tdRight}><Money value={i.balanceDue.toString()} /></td>
                  <td className={tdRight + (i.status === "OVERDUE" ? " text-negative" : "")}>{i.status === "OVERDUE" ? daysOverdue(i.dueDate, today) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}

      <section className="grid gap-4 xl:grid-cols-2">
        {recent.length > 0 && (
          <Card title="Recent money movements" actions={<Link href="/transactions" className="text-xs text-brand-ink underline">All</Link>}>
            <Table compact>
              <thead><tr><th className={th}>Date</th><th className={th}>What</th><th className={thRight}>Amount</th></tr></thead>
              <tbody>
                {recent.map((t) => (
                  <tr key={t.id}>
                    <td className={td + " whitespace-nowrap"}>{formatDate(t.transactionDate)}</td>
                    <td className={td}>{TX_LABEL[t.transactionType] ?? t.transactionType}<p className="text-xs text-ink-muted">{t.description} · {t.financialAccount.accountName}</p></td>
                    <td className={tdRight + " whitespace-nowrap" + (t.direction === "OUT" ? " text-negative" : " text-positive")}>{t.direction === "OUT" ? "−" : "+"}<Money value={t.amountBase.toString()} /></td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
        )}
        {full && prof.rows.length > 0 && (
          <Card title="Projects at a glance">
            <Table compact>
              <thead><tr><th className={th}>Project</th><th className={thRight}>Earned (period)</th><th className={thRight}>Net profit</th></tr></thead>
              <tbody>
                {prof.rows.slice(0, 8).map((r) => (
                  <tr key={r.id}>
                    <td className={td}><Link href={`/projects/${r.id}`} className="font-medium hover:text-brand-ink">{r.projectName}</Link><p className="text-xs text-ink-muted">{r.clientName} · contract <Money value={r.contract} /></p></td>
                    <td className={tdRight}><Money value={r.earned} /></td>
                    <td className={tdRight + (r.netProfit.isNegative() ? " text-negative" : "")}><Money value={r.netProfit} />{r.margin && <p className="text-xs text-ink-muted">{r.margin.toFixed(0)}%</p>}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
        )}
      </section>
    </div>
  );
}
