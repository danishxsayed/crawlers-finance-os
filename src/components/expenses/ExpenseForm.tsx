"use client";

import { MoneyInput } from "@/components/ui/MoneyInput";

import { useActionState, useMemo, useState } from "react";
import Link from "next/link";
import { saveExpenseAction } from "@/app/(app)/expenses/actions";
import type { ActionState } from "@/lib/actions/result";
import { D, formatMoney } from "@/lib/financial/money";
import { splitExpense } from "@/lib/financial/expense-allocation";
import { FormMessage, SelectField, TextArea, TextField } from "@/components/ui/form";
import { buttonClass } from "@/components/ui";
import { cn } from "@/lib/utils/cn";

type Split = { projectId: string; value: string };
const clean = (s: string) => s.replace(/[,₹%\s]/g, "");
const num = (s: string) => (/^\d+(\.\d{1,4})?$/.test(clean(s)) ? clean(s) : null);

export function ExpenseForm(props: {
  categories: { id: string; name: string }[];
  projects: { id: string; projectName: string }[];
  vendors: string[];
  initial?: Record<string, string>;
  initialSplits?: Split[];
  threshold: string;
  today: string;
}) {
  const [state, action] = useActionState<ActionState, FormData>(saveExpenseAction, undefined);
  const v: Record<string, string> = { costTo: "OVERHEAD", splitBy: "PERCENT", expenseDate: props.today, ...props.initial, ...state?.values };
  const f = state?.fields ?? {};
  const [amount, setAmount] = useState(v.amount ?? "");
  const [tax, setTax] = useState(v.taxAmount ?? "");
  const [costTo, setCostTo] = useState(v.costTo);
  const [splitBy, setSplitBy] = useState(v.splitBy);
  const [splits, setSplits] = useState<Split[]>(() =>
    state?.values?.splitsJson ? JSON.parse(state.values.splitsJson) : props.initialSplits?.length ? props.initialSplits : [{ projectId: "", value: "" }, { projectId: "", value: "" }],
  );
  const total = D(num(amount) ?? 0).plus(num(tax) ?? 0);
  const needsFounder = total.gte(D(props.threshold));

  const preview = useMemo(() => {
    if (costTo !== "SPLIT" || !num(amount) || D(num(amount)!).lte(0)) return null;
    try {
      const rows = splits.filter((s) => num(s.value));
      return splitExpense(num(amount)!, rows.map((s) => ({ projectId: s.projectId || null, ...(splitBy === "PERCENT" ? { percentage: num(s.value)! } : { amount: num(s.value)! }) })));
    } catch (e) {
      return (e as Error).message;
    }
  }, [costTo, amount, splits, splitBy]);

  return (
    <form action={action} className="max-w-4xl space-y-6">
      {v.id && <input type="hidden" name="id" value={v.id} />}
      <input type="hidden" name="splitsJson" value={JSON.stringify(splits)} />
      <FormMessage error={state?.error} />

      <fieldset className="grid gap-4 sm:grid-cols-3">
        <TextField label="Date" name="expenseDate" type="date" defaultValue={v.expenseDate} max={props.today} error={f.expenseDate} required />
        <SelectField label="Category" name="categoryId" defaultValue={v.categoryId ?? ""} error={f.categoryId} required
          options={[{ value: "", label: "Select category…" }, ...props.categories.map((c) => ({ value: c.id, label: c.name }))]} />
        <label className="block">
          <span className="text-sm font-medium">Vendor / paid to</span>
          <input name="vendorName" list="vendors" defaultValue={v.vendorName} className="mt-1 w-full rounded-md border border-line px-3 py-2 text-sm outline-none focus:border-brand" placeholder="e.g. AWS, Google, a freelancer" />
          <datalist id="vendors">{props.vendors.map((x) => <option key={x} value={x} />)}</datalist>
        </label>
        <TextField label="What was it for?" name="description" defaultValue={v.description} error={f.description} required className="sm:col-span-2" />
        <TextField label="Bill / invoice no." name="billNumber" defaultValue={v.billNumber} />
        <TextField label="Amount before GST (₹)" name="amount" money value={amount} onChange={(e) => setAmount(e.target.value)} error={f.amount} required hint="This is the cost that counts against projects" />
        <TextField label="GST on the bill (₹)" name="taxAmount" money value={tax} onChange={(e) => setTax(e.target.value)} error={f.taxAmount} hint="Leave empty if no GST" />
        <div className="self-end rounded-md bg-canvas px-3 py-2 text-sm">
          Total to pay <strong className="tabular-nums">{formatMoney(total)}</strong>
          <p className={cn("text-xs", needsFounder ? "text-pending" : "text-ink-muted")}>{needsFounder ? "Needs the founder's approval" : "A finance manager can approve"}</p>
        </div>
      </fieldset>

      <fieldset className="rounded-lg border border-line p-4">
        <legend className="px-1 text-sm font-medium">Whose cost is it?</legend>
        <input type="hidden" name="costTo" value={costTo} />
        <div className="mb-3 flex flex-wrap gap-2">
          {[["OVERHEAD", "Company overhead"], ["PROJECT", "One project"], ["SPLIT", "Split across projects"]].map(([k, label]) => (
            <button key={k} type="button" onClick={() => setCostTo(k)} aria-pressed={costTo === k}
              className={cn("rounded-full border px-3 py-1 text-sm", costTo === k ? "border-brand bg-brand/10 font-medium text-brand-ink" : "border-line text-ink-muted")}>
              {label}
            </button>
          ))}
        </div>
        {costTo === "PROJECT" && (
          <SelectField label="Project" name="projectId" defaultValue={v.projectId ?? ""} error={f.projectId} className="max-w-md"
            options={[{ value: "", label: "Select project…" }, ...props.projects.map((p) => ({ value: p.id, label: p.projectName }))]} />
        )}
        {costTo === "SPLIT" && (
          <div className="space-y-2">
            <input type="hidden" name="splitBy" value={splitBy} />
            <div className="flex items-center gap-2 text-xs">
              <span className="text-ink-muted">Split by</span>
              {[["PERCENT", "%"], ["AMOUNT", "₹"]].map(([k, l]) => (
                <button key={k} type="button" onClick={() => setSplitBy(k)} aria-pressed={splitBy === k}
                  className={cn("rounded px-2.5 py-1", splitBy === k ? "bg-brand text-white" : "bg-canvas text-ink-muted")}>{l}</button>
              ))}
            </div>
            {splits.map((s, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <select aria-label="Project" value={s.projectId} onChange={(e) => setSplits((xs) => xs.map((x, j) => (j === i ? { ...x, projectId: e.target.value } : x)))}
                  className="min-w-[220px] flex-1 rounded-md border border-line px-3 py-2 text-sm">
                  <option value="">Company overhead</option>
                  {props.projects.map((p) => <option key={p.id} value={p.id}>{p.projectName}</option>)}
                </select>
                <MoneyInput aria-label="Share" value={s.value} onChange={(e) => setSplits((xs) => xs.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
                  placeholder={splitBy === "PERCENT" ? "e.g. 50" : "e.g. 5000"} className="w-32 rounded-md border border-line px-3 py-2 text-right text-sm" />
                <span className="w-28 text-right text-xs text-ink-muted tabular-nums">
                  {Array.isArray(preview) && preview[splits.filter((x) => num(x.value)).indexOf(s)] ? `= ${formatMoney(preview[splits.filter((x) => num(x.value)).indexOf(s)].amount)}` : ""}
                </span>
                <button type="button" aria-label="Remove" onClick={() => setSplits((xs) => xs.filter((_, j) => j !== i))} className="text-ink-muted hover:text-negative">✕</button>
              </div>
            ))}
            <button type="button" className={buttonClass.small} onClick={() => setSplits((xs) => [...xs, { projectId: "", value: "" }])}>+ Add line</button>
            {(typeof preview === "string" || f.splits) && <p className="text-xs text-negative">{f.splits ?? preview}</p>}
            {Array.isArray(preview) && <p className="text-xs text-positive">✓ Split adds up to {formatMoney(num(amount)!)}</p>}
          </div>
        )}
        {costTo === "OVERHEAD" && <p className="text-sm text-ink-muted">Counted as a company cost, not against any project.</p>}
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <TextArea label="Notes" name="notes" defaultValue={v.notes} />
        <label className="block">
          <span className="text-sm font-medium">Attach bill / receipt</span>
          <input type="file" name="attachment" accept="application/pdf,image/png,image/jpeg,image/webp" className="mt-1 block w-full text-sm file:mr-3 file:rounded-md file:border file:border-line file:bg-surface file:px-3 file:py-1.5" />
          <span className="mt-1 block text-xs text-ink-muted">PDF, JPG, PNG or WebP, up to 15 MB. Stored privately.</span>
        </label>
      </div>

      <div className="flex flex-wrap gap-2">
        <button type="submit" name="intent" value="submit" className={buttonClass.primary}>Save & send for approval</button>
        <button type="submit" name="intent" value="draft" className={buttonClass.secondary}>Save draft</button>
        <Link href={v.id ? `/expenses/${v.id}` : "/expenses"} className={buttonClass.secondary}>Cancel</Link>
      </div>
    </form>
  );
}
