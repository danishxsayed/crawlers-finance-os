"use client";

import { MoneyInput } from "@/components/ui/MoneyInput";

import { useActionState, useState } from "react";
import { projectCommand } from "@/app/(app)/projects/actions";
import type { ActionState } from "@/lib/actions/result";
import { formatMoney } from "@/lib/financial/money";
import { toast } from "@/components/ui/Toaster";
import { buttonClass } from "@/components/ui";
import { CommissionFields, type CommissionInitial } from "./CommissionFields";

export interface CommissionView {
  agentName: string;
  ruleLabel: string;
  clientPrice: string;
  ourPrice: string;
  commission: string;
  received: string;
  paidPercent: string;
  due: string;
  paid: string;
  waiting: string;
  available: string;
  remaining: string;
  payouts: { id: string; number: string; date: string; amount: string; status: string }[];
}

function useCommand() {
  return useActionState<ActionState, FormData>(async (prev, form) => {
    const r = await projectCommand(prev, form);
    const first = r?.fields ? Object.values(r.fields).find(Boolean) : undefined;
    if (r?.error) toast(first && r.error.startsWith("Please fix") ? first : r.error, "error");
    else if (r?.message) toast(r.message);
    return r;
  }, undefined);
}

/** Project page: the agent's commission, how much is due, and paying him. Founder & finance manager only. */
export function CommissionCard(props: {
  projectId: string;
  view: CommissionView | null;
  initial: CommissionInitial;
  agents: { id: string; name: string }[];
  accounts: { id: string; accountName: string }[];
  isFounder: boolean;
  today: string;
  clientPrice: string;
}) {
  const v = props.view;
  const [editState, editAction] = useCommand();
  const [, payAction] = useCommand();
  const [editing, setEditing] = useState(!v);
  const row = (k: string, val: React.ReactNode, strong = false) => (
    <div className={`flex justify-between gap-3 ${strong ? "font-medium" : ""}`}><dt className={strong ? "" : "text-ink-muted"}>{k}</dt><dd className="text-right tabular-nums">{val}</dd></div>
  );

  return (
    <section className="rounded-lg border border-line bg-surface">
      <header className="flex items-center justify-between border-b border-line px-5 py-3">
        <h2 className="text-sm font-semibold">Middleman commission</h2>
        <span className="text-xs text-ink-muted">Hidden from the client</span>
      </header>
      <div className="space-y-4 p-5 text-sm">
        {v && (
          <>
            <dl className="space-y-1.5">
              {row("Agent", v.agentName)}
              {row("Client price", formatMoney(v.clientPrice))}
              {row("Our price", formatMoney(v.ourPrice))}
              {row("Agent's commission", formatMoney(v.commission), true)}
              {row("Paid out", v.ruleLabel)}
            </dl>
            <div>
              <div className="mb-1 flex justify-between text-xs text-ink-muted"><span>Client has paid {v.paidPercent}% (excl. GST)</span><span>{formatMoney(v.received)}</span></div>
              <div className="h-2 overflow-hidden rounded bg-canvas"><div className="h-full bg-brand" style={{ width: `${Math.min(100, Number(v.paidPercent))}%` }} /></div>
            </div>
            <dl className="space-y-1.5">
              {row("Due to agent so far", formatMoney(v.due))}
              {row("Already paid", formatMoney(v.paid))}
              {Number(v.waiting) > 0 && row("Waiting for approval / payment", formatMoney(v.waiting))}
              {row("Can be paid now", <span className={Number(v.available) > 0 ? "text-pending" : ""}>{formatMoney(v.available)}</span>, true)}
              {row("Still to come as the client pays", formatMoney(Number(v.remaining) - Number(v.available) > 0 ? String(Number(v.remaining) - Number(v.available)) : "0"))}
            </dl>

            {Number(v.available) > 0 && (
              <form action={payAction} className="space-y-2 rounded-md border border-line p-3">
                <input type="hidden" name="command" value="payout" />
                <input type="hidden" name="projectId" value={props.projectId} />
                <p className="font-medium">Pay {v.agentName}</p>
                <div className="flex flex-wrap gap-2">
                  <MoneyInput name="amount" defaultValue={v.available} aria-label="Amount" className="w-32 rounded border border-line px-2 py-1.5 text-right" />
                  <input type="date" name="payoutDate" defaultValue={props.today} aria-label="Date" className="rounded border border-line px-2 py-1.5" />
                </div>
                {props.isFounder ? (
                  <>
                    <select name="financialAccountId" defaultValue={props.accounts[0]?.id ?? ""} aria-label="Paid from" className="w-full rounded border border-line px-2 py-1.5">
                      <option value="">Send for approval instead (don&apos;t pay yet)</option>
                      {props.accounts.map((a) => <option key={a.id} value={a.id}>Paid now from {a.accountName}</option>)}
                    </select>
                    <select name="paymentMethod" defaultValue="BANK_TRANSFER" aria-label="Method" className="w-full rounded border border-line px-2 py-1.5">
                      {[["BANK_TRANSFER", "Bank transfer"], ["UPI", "UPI"], ["CASH", "Cash"], ["CHEQUE", "Cheque"]].map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </select>
                  </>
                ) : (
                  <p className="text-xs text-ink-muted">This goes to Approvals as an expense; once approved, mark it paid from the expense page.</p>
                )}
                <input name="reference" placeholder="UTR / reference (optional)" className="w-full rounded border border-line px-2 py-1.5" />
                <button className={buttonClass.primary}>{props.isFounder ? "Record payout" : "Request payout"}</button>
              </form>
            )}

            {v.payouts.length > 0 && (
              <ul className="divide-y divide-line text-xs">
                {v.payouts.map((p) => (
                  <li key={p.id} className="flex justify-between py-1.5">
                    <a href={`/expenses/${p.id}`} className="hover:text-brand-ink">{p.number} · {p.date}</a>
                    <span className="tabular-nums">{formatMoney(p.amount)} · {p.status}</span>
                  </li>
                ))}
              </ul>
            )}
            {!editing && <button type="button" onClick={() => setEditing(true)} className="text-xs text-brand-ink underline">Change commission</button>}
          </>
        )}

        {editing && (
          <form action={editAction} className="space-y-3">
            <input type="hidden" name="command" value="commission" />
            <input type="hidden" name="projectId" value={props.projectId} />
            <CommissionFields agents={props.agents} initial={props.initial} clientPrice={v?.clientPrice ?? props.clientPrice} errors={editState?.fields} alwaysOn={!!v} />
            <div className="flex gap-2">
              <button className={buttonClass.primary}>Save commission</button>
              {v && <button type="button" onClick={() => setEditing(false)} className={buttonClass.secondary}>Cancel</button>}
            </div>
          </form>
        )}
        {v && editing && Number(v.paid) + Number(v.waiting) === 0 && (
          <form action={editAction}>
            <input type="hidden" name="command" value="commission" />
            <input type="hidden" name="projectId" value={props.projectId} />
            <input type="hidden" name="commissionEnabled" value="0" />
            <button className="text-xs text-negative underline">Remove commission from this project</button>
          </form>
        )}
      </div>
    </section>
  );
}
