"use client";

import { MoneyInput } from "@/components/ui/MoneyInput";

import { useActionState, useMemo, useState } from "react";
import Link from "next/link";
import { saveProjectAction } from "@/app/(app)/projects/actions";
import type { ActionState } from "@/lib/actions/result";
import { D, formatMoney } from "@/lib/financial/money";
import { percentOf, resolveMilestoneAmounts } from "@/lib/financial/milestones";
import { FormMessage, SelectField, Submit, TextArea, TextField } from "@/components/ui/form";
import { buttonClass } from "@/components/ui";
import { cn } from "@/lib/utils/cn";
import { PROJECT_FILE_ACCEPT } from "@/components/projects/ProjectDocuments";
import { CommissionFields, NO_COMMISSION, type CommissionInitial } from "./CommissionFields";

export type MilestoneUnit = "AMOUNT" | "PERCENT";
export type MilestoneRow = {
  milestoneName: string;
  /** ₹ fixed amount or % of contract value */
  unit: MilestoneUnit;
  amount: string;
  percentage: string;
  dueDate: string;
  isBillingOnly: boolean;
  isFinal: boolean;
};

const TYPE_OPTIONS = [
  ["MOBILE_APP_DEVELOPMENT", "Mobile App Development"],
  ["WEBSITE_DEVELOPMENT", "Website Development"],
  ["SOFTWARE_DEVELOPMENT", "Software Development"],
  ["SAAS_DEVELOPMENT", "SaaS Development"],
  ["SEO", "SEO"],
  ["PERFORMANCE_MARKETING", "Performance Marketing"],
  ["MAINTENANCE", "Maintenance"],
  ["CONSULTING", "Consulting"],
  ["OTHER", "Other"],
].map(([value, label]) => ({ value, label }));

const MONTHLY_TYPES = ["SEO", "PERFORMANCE_MARKETING", "MAINTENANCE"];

const row = (milestoneName: string, extra: Partial<MilestoneRow> = {}): MilestoneRow => ({
  milestoneName, unit: "AMOUNT", amount: "", percentage: "", dueDate: "", isBillingOnly: false, isFinal: false, ...extra,
});
const TEMPLATE: MilestoneRow[] = [
  row("Advance", { isBillingOnly: true }),
  row("Design approval"),
  row("Development completion"),
  row("Final delivery", { isFinal: true }),
];

const amt = (s: string) => {
  const c = s.replace(/[,₹\s]/g, "");
  return /^\d+(\.\d{1,2})?$/.test(c) ? D(c) : D(0);
};
const pctVal = (s: string) => {
  const c = s.replace(/[%\s]/g, "");
  return /^\d{1,3}(\.\d{1,4})?$/.test(c) && D(c).gt(0) && D(c).lte(100) ? c : null;
};
/** Live ₹ for every row (same maths as the server). */
function liveAmounts(contract: string, rows: MilestoneRow[]) {
  try {
    return resolveMilestoneAmounts(
      amt(contract),
      rows.map((r) => (r.unit === "PERCENT" ? { unit: "PERCENT" as const, percentage: pctVal(r.percentage) ?? "100" } : { unit: "AMOUNT" as const, amount: amt(r.amount) })),
    ).map((a, i) => (rows[i].unit === "PERCENT" && !pctVal(rows[i].percentage) ? D(0) : a));
  } catch {
    return rows.map(() => D(0));
  }
}

export function ProjectForm(props: {
  initial?: Record<string, string>;
  initialMilestones?: MilestoneRow[];
  clients: { id: string; clientName: string }[];
  members: { id: string; name: string }[];
  agents: { id: string; name: string }[];
  initialCommission?: CommissionInitial;
}) {
  const [state, action] = useActionState<ActionState, FormData>(saveProjectAction, undefined);
  const v: Record<string, string> = { billingType: "MILESTONE", projectType: "MOBILE_APP_DEVELOPMENT", ...props.initial, ...state?.values };
  const f = state?.fields ?? {};
  const [billingType, setBillingType] = useState(v.billingType);
  const [contract, setContract] = useState(v.contractValue ?? "");
  const [rows, setRows] = useState<MilestoneRow[]>(() => {
    const saved = state?.values?.milestonesJson ? (JSON.parse(state.values.milestonesJson) as Partial<MilestoneRow>[]) : null;
    const base = saved ?? props.initialMilestones ?? TEMPLATE;
    return base.map((r) => ({ ...row(""), ...r }));
  });

  const amounts = useMemo(() => liveAmounts(contract, rows), [contract, rows]);
  const total = amounts.reduce((a, x) => a.plus(x), D(0));
  const diff = amt(contract).minus(total);
  const totalPct = percentOf(total, amt(contract));

  /** Switch one row between ₹ and %, converting the value it already has. */
  const switchUnit = (i: number, unit: MilestoneUnit) => {
    const r = rows[i];
    if (r.unit === unit) return;
    if (unit === "PERCENT") {
      const p = percentOf(amt(r.amount), amt(contract));
      update(i, { unit, percentage: p && p.gt(0) ? p.toString() : "" });
    } else {
      update(i, { unit, amount: amounts[i].gt(0) ? amounts[i].toFixed(2).replace(/\.00$/, "") : "" });
    }
  };
  const switchAll = (unit: MilestoneUnit) => rows.forEach((_, i) => switchUnit(i, unit));
  const update = (i: number, patch: Partial<MilestoneRow>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : patch.isFinal ? { ...r, isFinal: false } : r)));

  return (
    <form action={action} className="max-w-4xl space-y-6">
      {v.id && <input type="hidden" name="id" value={v.id} />}
      <input type="hidden" name="milestonesJson" value={billingType === "MILESTONE" ? JSON.stringify(rows) : "[]"} />
      <FormMessage error={state?.error} />

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Client"
          name="clientId"
          defaultValue={v.clientId ?? ""}
          error={f.clientId}
          required
          options={[{ value: "", label: "Select client…" }, ...props.clients.map((c) => ({ value: c.id, label: c.clientName }))]}
          hint={props.clients.length === 0 ? "Add a client first" : undefined}
        />
        <TextField label="Project name" name="projectName" defaultValue={v.projectName} error={f.projectName} required />
        <TextField label="Project code" name="projectCode" defaultValue={v.projectCode} error={f.projectCode} required />
        <SelectField
          label="Project type"
          name="projectType"
          defaultValue={v.projectType}
          options={TYPE_OPTIONS}
          onChange={(e) => setBillingType(MONTHLY_TYPES.includes(e.target.value) ? "MONTHLY" : "MILESTONE")}
        />
        <SelectField
          label="How is it billed?"
          name="billingType"
          value={billingType}
          onChange={(e) => setBillingType(e.target.value)}
          options={[
            { value: "MILESTONE", label: "Fixed price, by milestones" },
            { value: "MONTHLY", label: "Monthly retainer" },
          ]}
          hint={billingType === "MILESTONE" ? "Revenue is earned when each milestone is confirmed" : "Revenue is earned at the end of each month"}
        />
        <SelectField
          label="Project manager"
          name="projectManagerId"
          defaultValue={v.projectManagerId ?? ""}
          options={[{ value: "", label: "—" }, ...props.members.map((m) => ({ value: m.id, label: m.name }))]}
        />
        <TextField label="Start date" name="startDate" type="date" defaultValue={v.startDate} error={f.startDate} required />
        <TextField
          label={billingType === "MONTHLY" ? "Contract end date" : "Expected completion"}
          name="expectedCompletionDate"
          type="date"
          defaultValue={v.expectedCompletionDate}
          error={f.expectedCompletionDate}
        />
      </fieldset>

      <fieldset className="rounded-lg border border-line p-4">
        <legend className="px-1 text-sm font-medium">Contract value (₹, excluding GST)</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label={billingType === "MONTHLY" ? "Total for the contract term" : "Contract value"}
            name="contractValue"
            money
            value={contract}
            onChange={(e) => setContract(e.target.value)}
            error={f.contractValue}
            placeholder="700000"
            required
          />
          {billingType === "MONTHLY" && (
            <TextField label="Monthly fee" name="monthlyFee" money defaultValue={v.monthlyFee} error={f.monthlyFee} placeholder="40000" required />
          )}
        </div>
      </fieldset>

      <fieldset className="rounded-lg border border-line p-4">
        <legend className="px-1 text-sm font-medium">Middleman commission</legend>
        <CommissionFields
          agents={props.agents}
          initial={state?.values ? commissionFromValues(state.values) : props.initialCommission ?? NO_COMMISSION}
          clientPrice={contract}
          onClientPrice={setContract}
          errors={f}
        />
      </fieldset>

      {billingType === "MILESTONE" && (
        <fieldset className="rounded-lg border border-line p-4">
          <legend className="px-1 text-sm font-medium">Payment milestones</legend>
          <p className="mb-3 text-xs text-ink-muted">
            Tick <strong>Advance</strong> for deposits (held until final delivery). Mark exactly one row as <strong>Final</strong>. Milestones must add up to the contract value before the founder can activate the project.
          </p>
          {f.milestones && <p className="mb-2 text-xs text-negative">{f.milestones}</p>}
          <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
            <span className="text-ink-muted">Enter amounts as</span>
            <UnitToggle value={rows.every((r) => r.unit === "PERCENT") ? "PERCENT" : rows.every((r) => r.unit === "AMOUNT") ? "AMOUNT" : null} onChange={switchAll} label="all milestones" />
            <span className="text-ink-muted">— or switch each row on its own. % is worked out from the contract value.</span>
          </div>
          <div className="space-y-2">
            <div className="hidden grid-cols-[1fr_210px_150px_70px_60px_32px] gap-2 px-1 text-xs font-medium text-ink-muted sm:grid">
              <span>Milestone</span><span>Amount</span><span>Due date</span><span>Advance</span><span>Final</span><span />
            </div>
            {rows.map((r, i) => {
              const bad = f[`milestones.${i}.amount`] || f[`milestones.${i}.percentage`];
              return (
                <div key={i} className="grid grid-cols-2 gap-2 rounded-md bg-canvas/60 p-2 sm:grid-cols-[1fr_210px_150px_70px_60px_32px] sm:items-start sm:bg-transparent sm:p-0">
                  <input aria-label="Milestone name" value={r.milestoneName} onChange={(e) => update(i, { milestoneName: e.target.value })}
                    className={cn("col-span-2 rounded-md border px-3 py-2 text-sm sm:col-span-1", f[`milestones.${i}.milestoneName`] ? "border-negative" : "border-line")} placeholder="e.g. Design approval" />
                  <div className="col-span-2 sm:col-span-1">
                    <div className={cn("flex overflow-hidden rounded-md border bg-surface focus-within:border-brand", bad ? "border-negative" : "border-line")}>
                      <UnitToggle value={r.unit} onChange={(u) => switchUnit(i, u)} compact label={r.milestoneName || `milestone ${i + 1}`} />
                      {r.unit === "AMOUNT" ? (
                        <MoneyInput aria-label="Amount" value={r.amount} onChange={(e) => update(i, { amount: e.target.value })}
                          className="w-full min-w-0 px-2 py-2 text-right text-sm tabular-nums outline-none placeholder:text-ink-muted/50" placeholder="Amount" />
                      ) : (
                        <span className="flex w-full items-center">
                          <input aria-label="Percentage" value={r.percentage} inputMode="decimal" onChange={(e) => update(i, { percentage: e.target.value })}
                            className="w-full min-w-0 px-2 py-2 text-right text-sm tabular-nums outline-none placeholder:text-ink-muted/50" placeholder="e.g. 30" />
                          <span className="pr-2 text-sm text-ink-muted">%</span>
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-right text-[11px] text-ink-muted tabular-nums">
                      {r.unit === "PERCENT"
                        ? amounts[i].gt(0) ? `= ${formatMoney(amounts[i])}` : amt(contract).isZero() ? "enter contract value" : ""
                        : amounts[i].gt(0) && amt(contract).gt(0) ? `= ${percentOf(amounts[i], amt(contract))?.toString()}% of contract` : ""}
                    </p>
                    {bad && <p className="text-[11px] text-negative">{bad}</p>}
                  </div>
                  <input aria-label="Due date" type="date" value={r.dueDate} onChange={(e) => update(i, { dueDate: e.target.value })} className="rounded-md border border-line px-2 py-2 text-sm" />
                  <label className="flex items-center gap-1.5 text-xs sm:justify-center sm:pt-2.5">
                    <input type="checkbox" checked={r.isBillingOnly} disabled={r.isFinal} onChange={(e) => update(i, { isBillingOnly: e.target.checked })} className="accent-[#f5016c]" />
                    <span className="sm:hidden">Advance</span>
                  </label>
                  <label className="flex items-center gap-1.5 text-xs sm:justify-center sm:pt-2.5">
                    <input type="radio" name="finalPick" checked={r.isFinal} disabled={r.isBillingOnly} onChange={() => update(i, { isFinal: true })} className="accent-[#f5016c]" />
                    <span className="sm:hidden">Final</span>
                  </label>
                  <button type="button" aria-label="Remove milestone" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} className="text-ink-muted hover:text-negative sm:pt-2">✕</button>
                </div>
              );
            })}
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <button type="button" className={buttonClass.small}
              onClick={() => setRows((rs) => [...rs, row("", { unit: rs.length && rs.every((x) => x.unit === "PERCENT") ? "PERCENT" : "AMOUNT" })])}>
              + Add milestone
            </button>
            <p className="text-sm">
              Total <strong className="tabular-nums">{formatMoney(total)}</strong>
              {totalPct && <span className="text-ink-muted"> ({totalPct.toString()}%)</span>}
              {amt(contract).gt(0) && (
                diff.isZero()
                  ? <span className="ml-2 text-positive">✓ matches contract</span>
                  : <span className="ml-2 text-pending">{diff.gt(0) ? `${formatMoney(diff)} left to assign` : `${formatMoney(diff.abs())} over the contract`}</span>
              )}
            </p>
          </div>
        </fieldset>
      )}

      <fieldset className="rounded-lg border border-line p-4">
        <legend className="px-1 text-sm font-medium">Estimated costs (optional)</legend>
        <div className="grid gap-4 sm:grid-cols-3">
          <TextField label="Development" name="estimatedDevCost" money defaultValue={v.estimatedDevCost} error={f.estimatedDevCost} />
          <TextField label="Contractors" name="estimatedContractorCost" money defaultValue={v.estimatedContractorCost} error={f.estimatedContractorCost} />
          <TextField label="Other" name="estimatedOtherCost" money defaultValue={v.estimatedOtherCost} error={f.estimatedOtherCost} />
        </div>
      </fieldset>

      <fieldset className="rounded-lg border border-line p-4">
        <legend className="px-1 text-sm font-medium">Documents (optional)</legend>
        <p className="mb-3 text-xs text-ink-muted">
          {v.id ? "Files you pick here are added to the ones already on the project." : "Attach them now, or add them later on the project page."} PDF, Word, Excel or photos · up to 15 MB each.
          {state?.error && " If saving failed, pick the files again."}
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          {([["quotationFile", "Quotation"], ["agreementFile", "Agreement"], ["ndaFile", "NDA"], ["otherFiles", "Other files"]] as const).map(([name, label]) => (
            <label key={name} className="block text-sm">
              <span className="mb-1 block font-medium">{label}</span>
              <input
                type="file" name={name} accept={PROJECT_FILE_ACCEPT} multiple={name === "otherFiles"}
                className="block w-full rounded-md border border-line bg-surface text-xs file:mr-2 file:border-0 file:bg-canvas file:px-3 file:py-2 file:text-sm"
              />
            </label>
          ))}
        </div>
      </fieldset>

      <TextArea label="Description" name="description" defaultValue={v.description} />
      <TextArea label="Internal notes" name="internalNotes" defaultValue={v.internalNotes} />

      <div className="flex gap-2">
        <Submit>{v.id ? "Save draft" : "Create draft project"}</Submit>
        <Link href={v.id ? `/projects/${v.id}` : "/projects"} className={buttonClass.secondary}>Cancel</Link>
      </div>
    </form>
  );
}

/** Re-fill the commission inputs after a failed save. */
function commissionFromValues(v: Record<string, string>): CommissionInitial {
  let steps: CommissionInitial["steps"] = [];
  try {
    steps = JSON.parse(v.payoutStepsJson || "[]");
  } catch {
    steps = [];
  }
  return {
    enabled: v.commissionEnabled === "1", agentId: v.agentId ?? "", mode: v.commissionMode === "AMOUNT" ? "AMOUNT" : "PERCENT", value: v.commissionValue === "0" ? "" : v.commissionValue ?? "",
    payoutRule: (["PROPORTIONAL", "STEPS", "ON_FULL_PAYMENT"].includes(v.payoutRule) ? v.payoutRule : "PROPORTIONAL") as CommissionInitial["payoutRule"], steps, notes: "",
  };
}

/** ₹ / % switch. `value` null = rows are mixed. */
function UnitToggle({ value, onChange, compact, label }: { value: MilestoneUnit | null; onChange: (u: MilestoneUnit) => void; compact?: boolean; label: string }) {
  const btn = (u: MilestoneUnit, text: string) => (
    <button
      type="button"
      aria-pressed={value === u}
      aria-label={`${u === "AMOUNT" ? "Fixed amount" : "Percentage of contract"} for ${label}`}
      onClick={() => onChange(u)}
      className={cn(
        compact ? "px-2.5 text-sm" : "px-3 py-1 text-xs",
        value === u ? "bg-brand text-white" : "bg-canvas text-ink-muted hover:text-ink",
      )}
    >
      {text}
    </button>
  );
  return (
    <span className={cn("inline-flex shrink-0", compact ? "border-r border-line" : "overflow-hidden rounded-md border border-line")}>
      {btn("AMOUNT", "₹")}
      {btn("PERCENT", "%")}
    </span>
  );
}
