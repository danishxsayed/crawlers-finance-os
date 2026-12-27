"use client";

import { MoneyInput } from "@/components/ui/MoneyInput";

import { useActionState, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { recordPaymentAction } from "@/app/(app)/payments/actions";
import type { ActionState } from "@/lib/actions/result";
import { D, formatMoney } from "@/lib/financial/money";
import { FormMessage, SelectField, Submit, TextArea, TextField } from "@/components/ui/form";
import { buttonClass } from "@/components/ui";

export interface OpenInvoiceRow { id: string; invoiceNumber: string; invoiceDate: string; dueDate: string | null; balanceDue: string; projectName: string | null; overdue: boolean }

const clean = (s: string) => s.replace(/[,₹\s]/g, "");
const asD = (s: string) => (/^\d+(\.\d{1,2})?$/.test(clean(s)) ? D(clean(s)) : D(0));

export function PaymentForm(props: {
  clients: { id: string; clientName: string }[];
  accounts: { id: string; accountName: string }[];
  methods: { value: string; label: string }[];
  clientId?: string;
  focusInvoiceId?: string;
  openInvoices: OpenInvoiceRow[];
  today: string;
}) {
  const router = useRouter();
  const [state, action] = useActionState<ActionState, FormData>(recordPaymentAction, undefined);
  const v: Record<string, string> = { paymentMethod: "BANK_TRANSFER", paymentDate: props.today, financialAccountId: props.accounts[0]?.id ?? "", ...state?.values };
  const f = state?.fields ?? {};
  const MANUAL = "__manual";
  // Which invoice is being paid: the one we came from, else the oldest unpaid one. "Several invoices" = fill the table by hand.
  const byDate = [...props.openInvoices].sort((x, y) => x.invoiceDate.localeCompare(y.invoiceDate));
  const firstChoice = props.openInvoices.find((i) => i.id === props.focusInvoiceId)?.id ?? byDate[0]?.id ?? MANUAL;
  const [target, setTarget] = useState<string>(state?.values ? state.values.targetInvoice || MANUAL : firstChoice);
  const balanceOf = (id: string) => D(props.openInvoices.find((i) => i.id === id)?.balanceDue ?? "0");
  const startBalance = target !== MANUAL ? balanceOf(target).toFixed(2) : "";
  const [received, setReceived] = useState(v.amountReceived ?? startBalance);
  const [receivedTouched, setReceivedTouched] = useState(!!state?.values);
  const [tds, setTds] = useState(v.tdsAmount ?? "");
  const [alloc, setAlloc] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const i of props.openInvoices) init[i.id] = state?.values ? state.values[`alloc_${i.id}`] ?? "" : i.id === target ? startBalance : "";
    return init;
  });
  const gross = asD(received).plus(asD(tds));
  const allocated = useMemo(() => Object.values(alloc).reduce((a, x) => a.plus(asD(x)), D(0)), [alloc]);
  const left = gross.minus(allocated);

  /** Single-invoice mode: the invoice gets what was received + TDS, up to its balance. */
  const applyTo = (id: string, rec: string, t: string) => {
    if (id === MANUAL) return;
    const g = asD(rec).plus(asD(t));
    const bal = balanceOf(id);
    const take = g.lt(bal) ? g : bal;
    setAlloc(Object.fromEntries(props.openInvoices.map((i) => [i.id, i.id === id && take.gt(0) ? take.toFixed(2) : ""])));
  };
  const chooseInvoice = (id: string) => {
    setTarget(id);
    if (id === MANUAL) return;
    const rec = balanceOf(id).minus(asD(tds));
    const r = rec.gt(0) ? rec.toFixed(2) : "0";
    setReceived(r);
    setReceivedTouched(false);
    applyTo(id, r, tds);
  };
  const onReceived = (val: string) => {
    setReceived(val);
    setReceivedTouched(true);
    applyTo(target, val, tds);
  };
  const onTds = (val: string) => {
    setTds(val);
    if (target === MANUAL) return;
    // Client usually pays the balance less TDS: keep "received" in step unless it was typed by hand.
    if (!receivedTouched) {
      const rec = balanceOf(target).minus(asD(val));
      const r = rec.gt(0) ? rec.toFixed(2) : "0";
      setReceived(r);
      applyTo(target, r, val);
    } else applyTo(target, received, val);
  };

  const autoFill = () => {
    let rest = gross;
    const order = [...props.openInvoices].sort((a, b) => (a.id === props.focusInvoiceId ? -1 : b.id === props.focusInvoiceId ? 1 : a.invoiceDate.localeCompare(b.invoiceDate)));
    const next: Record<string, string> = {};
    for (const i of order) {
      const take = D(i.balanceDue).lt(rest) ? D(i.balanceDue) : rest;
      next[i.id] = take.gt(0) ? take.toFixed(2) : "";
      rest = rest.minus(take.gt(0) ? take : 0);
    }
    setAlloc(next);
  };

  return (
    <form action={action} className="max-w-4xl space-y-6">
      <FormMessage error={state?.error} />
      <fieldset className="grid gap-4 sm:grid-cols-3">
        <SelectField
          label="Client" name="clientId" required value={props.clientId ?? ""} error={f.clientId}
          onChange={(e) => router.push(`/payments/new?clientId=${e.target.value}`)}
          options={[{ value: "", label: "Select client…" }, ...props.clients.map((c) => ({ value: c.id, label: c.clientName }))]}
        />
        <TextField label="Payment date" name="paymentDate" type="date" defaultValue={v.paymentDate} max={props.today} error={f.paymentDate} required />
        <SelectField label="Deposited to" name="financialAccountId" defaultValue={v.financialAccountId} error={f.financialAccountId} options={props.accounts.map((a) => ({ value: a.id, label: a.accountName }))} />
        {props.clientId && (
          <label className="block sm:col-span-3">
            <span className="text-sm font-medium">Invoice being paid</span>
            <select name="targetInvoice" value={target} onChange={(e) => chooseInvoice(e.target.value)}
              className="mt-1 w-full rounded-md border border-line bg-surface px-3 py-2 text-sm">
              {byDate.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.invoiceNumber} — balance {formatMoney(i.balanceDue)}{i.projectName ? ` · ${i.projectName}` : ""}{i.overdue ? " · overdue" : ""}
                </option>
              ))}
              <option value={MANUAL}>{props.openInvoices.length ? "Several invoices / enter amounts manually" : "No unpaid invoices — keep as advance / credit"}</option>
            </select>
            <span className="mt-1 block text-xs text-ink-muted">
              {target === MANUAL ? "Type the amount received, then split it across invoices below." : "Amount received is filled with the balance due — change it if the client paid a different amount."}
            </span>
          </label>
        )}
        <TextField label="Amount received (₹)" name="amountReceived" money value={received} onChange={(e) => onReceived(e.target.value)} error={f.amountReceived} hint="What reached the bank / cash" required />
        <TextField label="TDS deducted by client (₹)" name="tdsAmount" money value={tds} onChange={(e) => onTds(e.target.value)} error={f.tdsAmount} hint="Leave empty if none" />
        <div className="self-end rounded-md bg-canvas px-3 py-2 text-sm">
          Settles <strong className="tabular-nums">{formatMoney(gross)}</strong> of invoices
        </div>
        <SelectField label="Method" name="paymentMethod" defaultValue={v.paymentMethod} options={props.methods} />
        <TextField label="Reference (UTR / UPI / cheque no.)" name="transactionRef" defaultValue={v.transactionRef} error={f.transactionRef} className="sm:col-span-2" />
      </fieldset>

      <fieldset className="rounded-lg border border-line p-4">
        <legend className="px-1 text-sm font-medium">Apply to invoices</legend>
        {!props.clientId ? (
          <p className="text-sm text-ink-muted">Pick a client to see their unpaid invoices.</p>
        ) : props.openInvoices.length === 0 ? (
          <p className="text-sm text-ink-muted">This client has no unpaid invoices. The whole amount will be kept as an advance / credit and can be applied later.</p>
        ) : (
          <>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <button type="button" onClick={() => { setTarget(MANUAL); autoFill(); }} className={buttonClass.small}>Fill oldest first</button>
              <p className="text-sm">
                Applied <strong className="tabular-nums">{formatMoney(allocated)}</strong> ·{" "}
                {left.isNegative() ? <span className="text-negative">{formatMoney(left.abs())} more than received</span> : <span className="text-ink-muted">{formatMoney(left)} left as credit</span>}
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-sm">
                <thead className="text-left text-xs uppercase tracking-wide text-ink-muted">
                  <tr><th className="py-2">Invoice</th><th>Date</th><th>Due</th><th className="text-right">Balance</th><th className="w-40 text-right">Apply</th></tr>
                </thead>
                <tbody>
                  {props.openInvoices.map((i) => (
                    <tr key={i.id} className={`border-t border-line ${i.id === props.focusInvoiceId ? "bg-brand/5" : ""}`}>
                      <td className="py-2">{i.invoiceNumber}{i.projectName && <p className="text-xs text-ink-muted">{i.projectName}</p>}</td>
                      <td>{i.invoiceDate}</td>
                      <td className={i.overdue ? "text-negative" : ""}>{i.dueDate ?? "—"}</td>
                      <td className="text-right tabular-nums">{formatMoney(i.balanceDue)}</td>
                      <td className="text-right">
                        <MoneyInput name={`alloc_${i.id}`} value={alloc[i.id] ?? ""} onChange={(e) => { setTarget(MANUAL); setAlloc((a) => ({ ...a, [i.id]: e.target.value })); }}
                          aria-label={`Apply to ${i.invoiceNumber}`} placeholder="0" className="w-36 rounded-md border border-line px-2 py-1.5 text-right tabular-nums" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </fieldset>

      <TextArea label="Notes" name="notes" defaultValue={v.notes} />
      <div className="flex gap-2">
        <Submit>Record payment</Submit>
        <Link href="/payments" className={buttonClass.secondary}>Cancel</Link>
      </div>
    </form>
  );
}
