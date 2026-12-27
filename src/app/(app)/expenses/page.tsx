import Link from "next/link";
import { prisma } from "@/lib/db/prisma";
import { requireActor } from "@/lib/auth/context";
import { can } from "@/lib/permissions";
import { listExpenses } from "@/modules/expenses/expense.service";
import { cn } from "@/lib/utils/cn";
import { expenseBadge } from "@/components/expenses/badge";
import { EmptyState, formatDate, LinkButton, Money, PageHeader, SearchBar, Stat, Table, td, tdRight, th, thRight } from "@/components/ui";

export const dynamic = "force-dynamic";
const TABS = [["", "All"], ["pending", "Needs approval"], ["unpaid", "Approved, not paid"], ["paid", "Paid"], ["draft", "Drafts & rejected"]] as const;

export default async function ExpensesPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; categoryId?: string; projectId?: string }> }) {
  const actor = await requireActor("expense.view");
  const sp = await searchParams;
  const [{ rows, totals }, categories] = await Promise.all([
    listExpenses(actor, { status: sp.status, q: sp.q, categoryId: sp.categoryId, projectId: sp.projectId }),
    prisma.expenseCategory.findMany({ where: { companyId: actor.companyId, ...(can(actor, "restricted.view") ? {} : { isRestricted: false }) }, orderBy: { name: "asc" } }),
  ]);
  return (
    <div>
      <PageHeader title="Expenses" subtitle="Company spending, approvals and payments" actions={can(actor, "expense.record") && <LinkButton href="/expenses/new">+ Add expense</LinkButton>} />
      <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Approved spend" value={<Money value={totals.approved} />} hint="Before GST, in this list" />
        <Stat label="Waiting for approval" value={<Money value={totals.pending} />} tone={totals.pending.gt(0) ? "pending" : undefined} />
        <Stat label="Approved, still to pay" value={<Money value={totals.unpaid} />} tone={totals.unpaid.gt(0) ? "negative" : undefined} />
        <Stat label="GST paid on bills" value={<Money value={totals.gst} />} hint="Input tax credit" />
      </div>
      <div className="mb-3 flex flex-wrap gap-1">
        {TABS.map(([k, l]) => (
          <Link key={k} href={`/expenses?${new URLSearchParams({ ...(k ? { status: k } : {}), ...(sp.q ? { q: sp.q } : {}) })}`}
            className={cn("rounded-full px-3 py-1 text-sm", (sp.status ?? "") === k ? "bg-brand/10 font-medium text-brand-ink" : "text-ink-muted hover:bg-surface")}>{l}</Link>
        ))}
      </div>
      <SearchBar placeholder="Description, vendor, bill or expense no." defaultValue={sp.q}>
        {sp.status && <input type="hidden" name="status" value={sp.status} />}
        {sp.projectId && <input type="hidden" name="projectId" value={sp.projectId} />}
        <select name="categoryId" defaultValue={sp.categoryId ?? ""} className="rounded-md border border-line bg-surface px-3 py-2 text-sm">
          <option value="">All categories</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </SearchBar>
      {rows.length === 0 ? (
        <EmptyState title="No expenses here" action={can(actor, "expense.record") && <LinkButton href="/expenses/new">+ Add expense</LinkButton>} />
      ) : (
        <Table>
          <thead><tr><th className={th}>Expense</th><th className={th}>Date</th><th className={th}>Category / vendor</th><th className={th}>Cost to</th><th className={th}>Status</th><th className={thRight}>Amount</th><th className={thRight}>Total paid</th></tr></thead>
          <tbody>
            {rows.map((e) => (
              <tr key={e.id} className="hover:bg-canvas/60">
                <td className={td}><Link href={`/expenses/${e.id}`} className="font-medium hover:text-brand-ink">{e.description}</Link><p className="text-xs text-ink-muted">{e.expenseNumber ?? "Draft"}</p></td>
                <td className={td}>{formatDate(e.expenseDate)}</td>
                <td className={td}>{e.category.name}{e.vendor && <p className="text-xs text-ink-muted">{e.vendor.name}</p>}</td>
                <td className={td + " text-xs"}>{e.allocations.map((a) => a.project?.projectName ?? "Overhead").join(", ")}</td>
                <td className={td}>{expenseBadge(e)}</td>
                <td className={tdRight}><Money value={e.amount.toString()} /></td>
                <td className={tdRight}><Money value={e.amount.plus(e.taxAmount).toString()} /></td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}
