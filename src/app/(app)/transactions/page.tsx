import Link from "next/link";
import { prisma } from "@/lib/db/prisma";
import { requireActor } from "@/lib/auth/context";
import { can } from "@/lib/permissions";
import { accountBalances, listTransactions, refundableCredits, TX_LABEL } from "@/modules/transactions/transaction.service";
import { ensureDefaultAccounts } from "@/modules/settings/settings.service";
import { sum } from "@/lib/financial/money";
import { Card, EmptyState, formatDate, Money, PageHeader, Stat, Table, td, tdRight, th, thRight, todayISO } from "@/components/ui";
import { ConfirmButton } from "@/components/ui/form";
import { ActionForm } from "@/components/ui/ActionForm";
import { RecordTransactionForm, TransferForm } from "@/components/transactions/RecordForms";
import { transactionCommand } from "./actions";

export const dynamic = "force-dynamic";
const d = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + "T00:00:00Z") : undefined);

export default async function TransactionsPage({ searchParams }: { searchParams: Promise<{ accountId?: string; type?: string; from?: string; to?: string; q?: string }> }) {
  const actor = await requireActor("transaction.view");
  const sp = await searchParams;
  await ensureDefaultAccounts(actor.companyId);
  const [balances, { rows, totals }, clients, credits] = await Promise.all([
    accountBalances(actor.companyId),
    listTransactions(actor, { accountId: sp.accountId, type: sp.type, from: d(sp.from), to: d(sp.to), q: sp.q }),
    prisma.client.findMany({ where: { companyId: actor.companyId }, select: { id: true, clientName: true }, orderBy: { clientName: "asc" } }),
    refundableCredits(actor),
  ]);
  const active = balances.filter((b) => b.status === "ACTIVE");
  const totalCash = sum(active.map((b) => b.balance));
  const canRecord = can(actor, "transaction.record");
  const today = todayISO();

  return (
    <div className="space-y-6">
      <PageHeader title="Transactions" subtitle="Every rupee in and out of the company's accounts. Balances are calculated, never typed in." />

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Cash & bank, all accounts" value={<Money value={totalCash} />} tone="positive" />
        {active.map((b) => (
          <Link key={b.id} href={`/transactions?accountId=${b.id}`}>
            <Stat label={b.accountName} value={<Money value={b.balance} tone="auto" />} hint={b.notes ?? b.accountType.replace("_", " ").toLowerCase()} />
          </Link>
        ))}
      </section>

      {canRecord && (
        <div className="grid gap-4 lg:grid-cols-2">
          <details className="rounded-lg border border-line bg-surface">
            <summary className="cursor-pointer px-5 py-3 text-sm font-medium">+ Record money in / out…</summary>
            <div className="border-t border-line p-5">
              <RecordTransactionForm accounts={active} clients={clients} today={today} canRestricted={can(actor, "restricted.view")}
                credits={credits.map((c) => ({ id: c.id, clientId: c.clientId, receiptNumber: c.receiptNumber, unallocatedAmount: c.unallocatedAmount.toString() }))} />
              <p className="mt-3 text-xs text-ink-muted">Client payments are recorded on the Payments page and expense payments on the expense — they appear here automatically.</p>
            </div>
          </details>
          <details className="rounded-lg border border-line bg-surface">
            <summary className="cursor-pointer px-5 py-3 text-sm font-medium">⇄ Transfer between accounts…</summary>
            <div className="border-t border-line p-5"><TransferForm accounts={active} today={today} /></div>
          </details>
        </div>
      )}

      <Card title="All transactions" actions={<span className="text-xs text-ink-muted">In <Money value={totals.in} /> · Out <Money value={totals.out} /> (excl. transfers)</span>}>
        <form className="mb-4 flex flex-wrap items-end gap-2 text-sm">
          <select name="accountId" defaultValue={sp.accountId ?? ""} className="rounded-md border border-line px-3 py-2"><option value="">All accounts</option>{balances.map((b) => <option key={b.id} value={b.id}>{b.accountName}</option>)}</select>
          <select name="type" defaultValue={sp.type ?? ""} className="rounded-md border border-line px-3 py-2"><option value="">All types</option>{Object.entries(TX_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <input type="date" name="from" defaultValue={sp.from} className="rounded-md border border-line px-3 py-2" aria-label="From" />
          <input type="date" name="to" defaultValue={sp.to} className="rounded-md border border-line px-3 py-2" aria-label="To" />
          <input name="q" defaultValue={sp.q} placeholder="Search" className="rounded-md border border-line px-3 py-2" />
          <button className="rounded-md border border-line px-3 py-2">Filter</button>
        </form>
        {rows.length === 0 ? <EmptyState title="No transactions yet" /> : (
          <Table>
            <thead><tr><th className={th}>Date</th><th className={th}>Type</th><th className={th}>Description</th><th className={th}>Account</th><th className={thRight}>In</th><th className={thRight}>Out</th><th className={th}></th></tr></thead>
            <tbody>
              {rows.map((t) => (
                <tr key={t.id} className={t.isReversed || t.reversalOfId ? "text-ink-muted" : ""}>
                  <td className={td}>{formatDate(t.transactionDate)}</td>
                  <td className={td}>{TX_LABEL[t.transactionType]}{t.reversalOfId && <p className="text-xs">reversal</p>}</td>
                  <td className={td}>
                    <span className={t.isReversed ? "line-through" : ""}>{t.description}</span>
                    <p className="text-xs text-ink-muted">{[t.counterparty, t.reference].filter(Boolean).join(" · ")}</p>
                    {t.paymentId && t.transactionType === "CLIENT_PAYMENT" && <Link href={`/payments/${t.paymentId}`} className="text-xs text-brand-ink underline">payment</Link>}
                    {t.expenseId && <Link href={`/expenses/${t.expenseId}`} className="text-xs text-brand-ink underline">expense</Link>}
                  </td>
                  <td className={td}>{t.financialAccount.accountName}</td>
                  <td className={tdRight + " text-positive"}>{t.direction === "IN" ? <Money value={t.amount.toString()} /> : ""}</td>
                  <td className={tdRight}>{t.direction === "OUT" ? <Money value={t.amount.toString()} /> : ""}</td>
                  <td className={td}>
                    {can(actor, "period.reopen") && !t.reversalOfId && !t.isReversed && !["CLIENT_PAYMENT", "EXPENSE_PAYMENT"].includes(t.transactionType) && (
                      <ActionForm action={transactionCommand} hidden={{ command: "reverse", transactionId: t.id }}>
                        <ConfirmButton label="Reverse" variant="small" confirmLabel="Reverse" question="Reason:">
                          <input name="reason" required className="w-32 rounded border border-line px-1.5 py-0.5 text-xs" />
                        </ConfirmButton>
                      </ActionForm>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}
