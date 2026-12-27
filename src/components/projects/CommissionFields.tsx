"use client";

import { MoneyInput } from "@/components/ui/MoneyInput";

import { Fragment, useState } from "react";
import { D, formatMoney, type Decimal } from "@/lib/financial/money";
import { clientPriceFor, commissionDue, splitClientPrice, validateSteps, type CommissionMode, type PayoutRule } from "@/lib/financial/commission";
import { cn } from "@/lib/utils/cn";

export interface CommissionInitial {
  enabled: boolean;
  agentId: string;
  mode: CommissionMode;
  value: string;
  payoutRule: PayoutRule;
  steps: { atPercent: string; payPercent: string }[];
  notes: string;
}

export const NO_COMMISSION: CommissionInitial = { enabled: false, agentId: "", mode: "PERCENT", value: "", payoutRule: "PROPORTIONAL", steps: [], notes: "" };
const DEFAULT_STEPS = [{ atPercent: "30", payPercent: "30" }, { atPercent: "60", payPercent: "60" }, { atPercent: "100", payPercent: "100" }];
const num = (s: string) => {
  const c = s.replace(/[,₹%\s]/g, "");
  return /^\d+(\.\d+)?$/.test(c) ? c : "0";
};

/**
 * Middleman commission inputs. Emits hidden fields read by the server:
 * commissionEnabled, agentId, agentName, commissionMode, commissionValue, payoutRule, payoutStepsJson, commissionNotes.
 * In the project form, "Our price" + commission fills in the contract (client) price.
 */
export function CommissionFields(props: {
  agents: { id: string; name: string }[];
  initial: CommissionInitial;
  /** Client price (contract value) — for the live split preview. */
  clientPrice: string;
  /** Project form only: set the contract value from our price + commission. */
  onClientPrice?: (price: string) => void;
  errors?: Record<string, string | undefined>;
  alwaysOn?: boolean;
}) {
  const i = props.initial;
  const [enabled, setEnabled] = useState(props.alwaysOn || i.enabled);
  const [agentId, setAgentId] = useState(i.agentId || (props.agents.length ? "" : "__new"));
  const [agentName, setAgentName] = useState("");
  const [mode, setMode] = useState<CommissionMode>(i.mode);
  const [value, setValue] = useState(i.value);
  const [rule, setRule] = useState<PayoutRule>(i.payoutRule);
  const [steps, setSteps] = useState(i.steps.length ? i.steps : DEFAULT_STEPS);
  const [ourPrice, setOurPrice] = useState("");
  const e = props.errors ?? {};

  const pushPrice = (op: string, m: CommissionMode, v: string) => {
    if (!props.onClientPrice || !D(num(op)).gt(0) || !D(num(v)).gt(0)) return;
    props.onClientPrice(clientPriceFor(num(op), m, num(v)).toFixed(2).replace(/\.00$/, ""));
  };

  let split: { commission: Decimal; ourPrice: Decimal } | null = null;
  try {
    if (D(num(props.clientPrice)).gt(0) && D(num(value)).gt(0)) split = splitClientPrice(num(props.clientPrice), mode, num(value));
  } catch {
    split = null;
  }
  const stepError = rule === "STEPS" ? validateSteps(steps) : null;
  const example = split && D(num(props.clientPrice)).gt(0)
    ? commissionDue({ commission: split.commission, clientPrice: num(props.clientPrice), receivedExGst: D(num(props.clientPrice)).times(0.3), rule, steps })
    : null;

  const input = "w-full rounded-md border border-line bg-surface px-3 py-2 text-sm";
  return (
    <div className="@container space-y-4">
      <input type="hidden" name="commissionEnabled" value={enabled ? "1" : "0"} />
      {enabled && (
        <>
          <input type="hidden" name="agentId" value={agentId === "__new" ? "" : agentId} />
          <input type="hidden" name="agentName" value={agentId === "__new" ? agentName : ""} />
          <input type="hidden" name="commissionMode" value={mode} />
          <input type="hidden" name="commissionValue" value={num(value)} />
          <input type="hidden" name="payoutRule" value={rule} />
          <input type="hidden" name="payoutStepsJson" value={JSON.stringify(rule === "STEPS" ? steps : [])} />
        </>
      )}
      {!props.alwaysOn && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={enabled} onChange={(ev) => setEnabled(ev.target.checked)} className="accent-[#f5016c]" />
          A middleman (agent) brought this project and gets a commission
        </label>
      )}
      {enabled && (
        <>
          <div className="grid gap-4 @md:grid-cols-2">
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Agent</span>
              <select value={agentId} onChange={(ev) => setAgentId(ev.target.value)} className={input}>
                {props.agents.length > 0 && <option value="">Choose…</option>}
                {props.agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                <option value="__new">+ New agent…</option>
              </select>
              {e.agentId && <span className="mt-1 block text-xs text-negative">{e.agentId}</span>}
            </label>
            {agentId === "__new" && (
              <label className="block text-sm">
                <span className="mb-1 block font-medium">New agent&apos;s name</span>
                <input value={agentName} onChange={(ev) => setAgentName(ev.target.value)} className={input} placeholder="e.g. Ravi Kulkarni" />
                {e.agentName && <span className="mt-1 block text-xs text-negative">{e.agentName}</span>}
              </label>
            )}
          </div>

          <div className="grid gap-4 @md:grid-cols-2 @3xl:grid-cols-3">
            <div className="text-sm">
              <span className="mb-1 block font-medium">Commission</span>
              <div className="flex">
                <span className="inline-flex shrink-0 overflow-hidden rounded-l-md border border-r-0 border-line">
                  {(["PERCENT", "AMOUNT"] as const).map((m) => (
                    <button key={m} type="button" aria-pressed={mode === m} onClick={() => { setMode(m); pushPrice(ourPrice, m, value); }}
                      aria-label={m === "PERCENT" ? "Commission as a percentage" : "Commission as a fixed amount"}
                      className={cn("px-3 text-sm", m === "AMOUNT" && "border-l border-line", mode === m ? "bg-brand text-white" : "bg-canvas text-ink hover:bg-surface")}>{m === "PERCENT" ? "%" : "₹"}</button>
                  ))}
                </span>
                <MoneyInput value={mode === "AMOUNT" ? value : value.replace(/,/g, "")} aria-label="Commission value" placeholder={mode === "PERCENT" ? "30" : "3000"}
                  onChange={(ev) => { setValue(ev.target.value); pushPrice(ourPrice, mode, ev.target.value); }}
                  className="w-full min-w-0 rounded-r-md border border-line bg-surface px-3 py-2 text-sm" />
              </div>
              <span className="mt-1 block text-xs text-ink-muted">{mode === "PERCENT" ? "% added on top of our price" : "Fixed rupees added on top of our price"}</span>
              {e.commissionValue && <span className="mt-1 block text-xs text-negative">{e.commissionValue}</span>}
            </div>
            {props.onClientPrice && (
              <label className="block text-sm">
                <span className="mb-1 block font-medium">Our price (optional helper)</span>
                <MoneyInput value={ourPrice} placeholder="10,000" className={input}
                  onChange={(ev) => { setOurPrice(ev.target.value); pushPrice(ev.target.value, mode, value); }} />
                <span className="mt-1 block text-xs text-ink-muted">Fills in the contract value as our price + commission</span>
              </label>
            )}
            <div className="space-y-0.5 rounded-md bg-canvas px-3 py-2 text-sm @md:col-span-2 @3xl:col-span-1">
              {split ? (
                <>
                  <p className="flex justify-between gap-3 whitespace-nowrap"><span className="text-ink-muted">Client pays</span><span className="tabular-nums">{formatMoney(num(props.clientPrice))}</span></p>
                  <p className="flex justify-between gap-3 whitespace-nowrap"><span className="text-ink-muted">Our price</span><span className="tabular-nums">{formatMoney(split.ourPrice)}</span></p>
                  <p className="flex justify-between gap-3 whitespace-nowrap font-medium"><span>Agent&apos;s commission</span><span className="tabular-nums">{formatMoney(split.commission)}</span></p>
                </>
              ) : <p className="text-ink-muted">Enter the contract value and commission to see the split.</p>}
            </div>
          </div>

          <div className="text-sm">
            <span className="mb-1 block font-medium">When is the agent paid?</span>
            <div className="flex flex-wrap gap-3">
              {([["PROPORTIONAL", "Same % as the client pays"], ["STEPS", "Custom steps"], ["ON_FULL_PAYMENT", "After the client pays in full"]] as const).map(([k, l]) => (
                <label key={k} className="flex items-center gap-1.5">
                  <input type="radio" checked={rule === k} onChange={() => setRule(k)} className="accent-[#f5016c]" /> {l}
                </label>
              ))}
            </div>
            {rule === "STEPS" && (
              <div className="mt-3 space-y-2">
                <div className="grid w-fit grid-cols-[auto_auto_auto_auto] items-center gap-x-2 gap-y-2">
                  <span className="text-xs text-ink-muted">Client has paid</span>
                  <span />
                  <span className="text-xs text-ink-muted">Agent is due (of his commission)</span>
                  <span />
                  {steps.map((s, idx) => (
                    <Fragment key={idx}>
                      <span className="inline-flex items-center gap-1">
                        <input value={s.atPercent} inputMode="decimal" aria-label={`Step ${idx + 1} client paid %`} onChange={(ev) => setSteps(steps.map((x, j) => (j === idx ? { ...x, atPercent: ev.target.value } : x)))} className="w-16 rounded border border-line px-2 py-1 text-right" />%
                      </span>
                      <span className="text-ink-muted">→</span>
                      <span className="inline-flex items-center gap-1">
                        <input value={s.payPercent} inputMode="decimal" aria-label={`Step ${idx + 1} agent %`} onChange={(ev) => setSteps(steps.map((x, j) => (j === idx ? { ...x, payPercent: ev.target.value } : x)))} className="w-16 rounded border border-line px-2 py-1 text-right" />%
                      </span>
                      {steps.length > 1 ? <button type="button" onClick={() => setSteps(steps.filter((_, j) => j !== idx))} className="text-xs text-negative">Remove</button> : <span />}
                    </Fragment>
                  ))}
                </div>
                <button type="button" onClick={() => setSteps([...steps.slice(0, -1), { atPercent: "", payPercent: "" }, steps[steps.length - 1] ?? { atPercent: "100", payPercent: "100" }])} className="text-xs text-brand-ink">+ Add step</button>
                {(stepError || e.payoutSteps) && <p className="text-xs text-negative">{stepError ?? e.payoutSteps}</p>}
              </div>
            )}
            {example && !stepError && (
              <p className="mt-2 text-xs text-ink-muted">Example: when the client has paid 30%, the agent is due {formatMoney(example)}.</p>
            )}
          </div>
          <p className="text-xs text-ink-muted">The commission is never shown on quotations, invoices or receipts — the client only sees the full price.</p>
        </>
      )}
    </div>
  );
}
