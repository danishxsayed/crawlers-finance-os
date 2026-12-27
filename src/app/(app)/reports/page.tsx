import Link from "next/link";
import { Suspense } from "react";
import { requireActor } from "@/lib/auth/context";
import { can } from "@/lib/permissions";
import { prisma } from "@/lib/db/prisma";
import { formatMoney } from "@/lib/financial/money";
import { Card, PageHeader, Table, buttonClass, td, tdRight, th, thRight } from "@/components/ui";
import { PeriodFilter } from "@/components/charts/PeriodFilter";
import { buildReport, isReportKind, REPORTS, visibleReports } from "@/modules/reports/report.tables";
import { resolvePeriod } from "@/modules/reports/report.service";
import type { Cell, Column } from "@/lib/export/tables";

export const dynamic = "force-dynamic";

function show(v: Cell, c: Column) {
  if (v == null || v === "") return "";
  if (c.kind === "money") return formatMoney(String(v));
  if (c.kind === "percent") return `${Number(v).toFixed(1)}%`;
  if (c.kind === "date" && typeof v === "string") return new Date(v + "T00:00:00Z").toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
  return String(v);
}

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await requireActor("report.view");
  const sp = await searchParams;
  const kinds = visibleReports(actor);
  const kind = isReportKind(sp.r) && kinds.includes(sp.r) ? sp.r : kinds[0];
  const company = await prisma.company.findUniqueOrThrow({ where: { id: actor.companyId }, select: { financialYearStartMonth: true } });
  const period = resolvePeriod(sp.p ?? (kind === "monthly" ? "prev_month" : undefined), sp.from, sp.to, company.financialYearStartMonth);
  const t = await buildReport(actor, kind, period.range, period.label);
  const q = new URLSearchParams({ p: period.key, ...(period.key === "custom" ? { from: sp.from ?? "", to: sp.to ?? "" } : {}) }).toString();
  const money = (v: string) => (/^-?\d+(\.\d+)?$/.test(v) ? formatMoney(v) : v);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Reports"
        subtitle="Every figure is calculated from invoices, payments, expenses and bank entries — nothing typed in by hand."
        actions={can(actor, "period.close") || can(actor, "report.viewAll") ? <Link href="/reports/close" className={buttonClass.secondary}>Month-end close</Link> : undefined}
      />
      <nav className="flex flex-wrap gap-1 border-b border-line" aria-label="Report">
        {kinds.map((k) => (
          <Link key={k} href={`/reports?r=${k}&${q}`} className={`-mb-px border-b-2 px-3 py-2 text-sm ${k === kind ? "border-brand font-medium text-ink" : "border-transparent text-ink-muted hover:text-ink"}`}>
            {REPORTS[k].label}
          </Link>
        ))}
      </nav>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm text-ink-muted">{REPORTS[kind].hint}</p>
          <p className="text-xs text-ink-muted">{t.subtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {kind !== "receivables" && <Suspense><PeriodFilter value={period.key} from={sp.from} to={sp.to} /></Suspense>}
          {can(actor, "report.export") && (
            <span className="inline-flex gap-1" aria-label="Export">
              {(["csv", "xlsx", "pdf"] as const).map((f) => (
                <a key={f} href={`/api/reports/${kind}?format=${f}&${q}`} className={buttonClass.small}>{f === "xlsx" ? "Excel" : f.toUpperCase()}</a>
              ))}
            </span>
          )}
        </div>
      </div>

      {t.summary && (
        <Card>
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
            {t.summary.map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3 border-b border-line py-1.5">
                <dt className="text-ink-muted">{k}</dt>
                <dd className="font-medium tabular-nums">{money(v)}</dd>
              </div>
            ))}
          </dl>
        </Card>
      )}

      <Card>
        <Table>
          <thead>
            <tr>{t.columns.map((c) => <th key={c.label} className={c.kind && c.kind !== "text" && c.kind !== "date" ? thRight : th}>{c.label}</th>)}</tr>
          </thead>
          <tbody>
            {t.rows.length === 0 && <tr><td className={td + " text-ink-muted"} colSpan={t.columns.length}>Nothing in this period.</td></tr>}
            {t.rows.map((r, i) => (
              <tr key={i}>{r.map((v, j) => <td key={j} className={t.columns[j].kind && t.columns[j].kind !== "text" && t.columns[j].kind !== "date" ? tdRight + (String(v).startsWith("-") ? " text-negative" : "") : td}>{show(v, t.columns[j])}</td>)}</tr>
            ))}
            {t.totals && t.rows.length > 0 && (
              <tr className="font-semibold">{t.totals.map((v, j) => <td key={j} className={t.columns[j].kind && t.columns[j].kind !== "text" && t.columns[j].kind !== "date" ? tdRight : td}>{show(v, t.columns[j])}</td>)}</tr>
            )}
          </tbody>
        </Table>
        {t.notes?.map((n) => <p key={n} className="mt-3 text-xs text-ink-muted">{n}</p>)}
      </Card>
    </div>
  );
}
