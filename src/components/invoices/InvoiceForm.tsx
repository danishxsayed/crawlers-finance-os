"use client";

import { MoneyInput } from "@/components/ui/MoneyInput";

import { useActionState, useMemo, useState } from "react";
import Link from "next/link";
import { saveInvoiceAction } from "@/app/(app)/invoices/actions";
import type { ActionState } from "@/lib/actions/result";
import { D, formatMoney } from "@/lib/financial/money";
import { calculateInvoice, determineTaxType, type GstTreatment } from "@/lib/financial/gst";
import { FormMessage, SelectField, Submit, TextArea, TextField } from "@/components/ui/form";
import { buttonClass } from "@/components/ui";
import { cn } from "@/lib/utils/cn";

export type LineRow = { description: string; sacCode: string; quantity: string; unitPrice: string; discountAmount: string; gstRate: string; milestoneId: string };

export interface InvoiceFormData {
  company: { stateCode: string; gstRegistered: boolean; defaultSac: string; defaultGstRate: string; paymentTermsDays: number };
  clients: { id: string; clientName: string; stateCode: string | null; country: string; gstTreatment: GstTreatment }[];
  projects: { id: string; clientId: string; projectName: string; milestones: { id: string; milestoneName: string; amount: string; billed: boolean; isBillingOnly: boolean; remaining?: string }[] }[];
  issuedInvoices: { id: string; clientId: string; invoiceNumber: string }[];
}

const TYPES = [
  { value: "TAX_INVOICE", label: "Tax invoice" },
  { value: "ADVANCE_INVOICE", label: "Advance invoice" },
  { value: "FINAL_INVOICE", label: "Final invoice" },
  { value: "PROFORMA_INVOICE", label: "Proforma (quotation)" },
  { value: "DEBIT_NOTE", label: "Debit note (extra charge)" },
];
const RATES = ["0", "5", "12", "18", "28"];

const clean = (s: string) => s.replace(/[,₹\s]/g, "");
const valid = (s: string, allowEmpty = false) => (allowEmpty && clean(s) === "") || /^\d+(\.\d{1,2})?$/.test(clean(s));

export function InvoiceForm({ data, initial, initialLines }: { data: InvoiceFormData; initial?: Record<string, string>; initialLines?: LineRow[] }) {
  const [state, action] = useActionState<ActionState, FormData>(saveInvoiceAction, undefined);
  const v: Record<string, string> = { documentType: "TAX_INVOICE", ...initial, ...state?.values };
  const f = state?.fields ?? {};
  const blank = (): LineRow => ({ description: "", sacCode: data.company.defaultSac, quantity: "1", unitPrice: "", discountAmount: "", gstRate: data.company.defaultGstRate, milestoneId: "" });

  const [docType, setDocType] = useState(v.documentType);
  const [clientId, setClientId] = useState(v.clientId ?? "");
  const [projectId, setProjectId] = useState(v.projectId ?? "");
  const [lines, setLines] = useState<LineRow[]>(() => (state?.values?.linesJson ? JSON.parse(state.values.linesJson) : initialLines?.length ? initialLines : [blank()]));

  const client = data.clients.find((c) => c.id === clientId);
  const projects = data.projects.filter((p) => p.clientId === clientId);
  const project = projects.find((p) => p.id === projectId);
  const usedMilestones = new Set(lines.map((l) => l.milestoneId).filter(Boolean));

  const taxType = useMemo(() => {
    if (!client) return null;
    try {
      return determineTaxType({
        documentType: docType as "TAX_INVOICE", companyGstRegistered: data.company.gstRegistered, companyStateCode: data.company.stateCode,
        clientGstTreatment: client.gstTreatment, clientStateCode: client.stateCode, clientCountry: client.country,
      });
    } catch {
      return null;
    }
  }, [client, docType, data.company]);

  const totals = useMemo(() => {
    if (!taxType) return null;
    const ok = lines.filter((l) => valid(l.unitPrice) && valid(l.quantity) && valid(l.discountAmount, true) && D(clean(l.quantity)).gt(0));
    if (ok.length === 0) return null;
    try {
      return calculateInvoice(ok.map((l) => ({ quantity: clean(l.quantity), unitPrice: clean(l.unitPrice), discountAmount: clean(l.discountAmount) || "0", gstRate: l.gstRate })), taxType);
    } catch {
      return null;
    }
  }, [lines, taxType]);

  const update = (i: number, patch: Partial<LineRow>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const addMilestone = (id: string) => {
    const m = project?.milestones.find((x) => x.id === id);
    if (!m) return;
    const left = m.remaining ?? m.amount;
    const part = Number(left) < Number(m.amount) - 0.005;
    const row: LineRow = { ...blank(), description: `${project!.projectName} — ${m.milestoneName}${part ? " (balance)" : ""}`, unitPrice: left, milestoneId: m.id };
    setLines((ls) => (ls.length === 1 && !ls[0].description && !ls[0].unitPrice ? [row] : [...ls, row]));
    if (m.isBillingOnly && docType === "TAX_INVOICE") setDocType("ADVANCE_INVOICE");
  };

  const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  const due = new Date(Date.parse((v.invoiceDate ?? today) + "T00:00:00Z") + data.company.paymentTermsDays * 86_400_000).toISOString().slice(0, 10);
  const TAX_LABEL = { INTRA_STATE: "CGST + SGST (same state)", INTER_STATE: "IGST (other state)", ZERO_RATED: "No GST — export under LUT / SEZ", NONE: "No GST (proforma)" } as const;

  return (
    <form action={action} className="max-w-5xl space-y-6">
      {v.id && <input type="hidden" name="id" value={v.id} />}
      <input type="hidden" name="linesJson" value={JSON.stringify(lines)} />
      <FormMessage error={f.lines ?? state?.error} />

      <fieldset className="grid gap-4 sm:grid-cols-3">
        <SelectField label="Document" name="documentType" value={docType} onChange={(e) => setDocType(e.target.value)} options={TYPES} />
        <SelectField
          label="Client" name="clientId" value={clientId} required error={f.clientId}
          onChange={(e) => { setClientId(e.target.value); setProjectId(""); }}
          options={[{ value: "", label: "Select client…" }, ...data.clients.map((c) => ({ value: c.id, label: c.clientName }))]}
        />
        <SelectField
          label="Project" name="projectId" value={projectId} error={f.projectId} onChange={(e) => setProjectId(e.target.value)}
          options={[{ value: "", label: projects.length ? "— none —" : "No active projects" }, ...projects.map((p) => ({ value: p.id, label: p.projectName }))]}
        />
        <TextField label="Invoice date" name="invoiceDate" type="date" defaultValue={v.invoiceDate ?? today} error={f.invoiceDate} required />
        {docType !== "PROFORMA_INVOICE" ? (
          <TextField label="Due date" name="dueDate" type="date" defaultValue={v.dueDate ?? due} error={f.dueDate} hint={`Default: ${data.company.paymentTermsDays} days`} />
        ) : (
          <TextField label="Valid until" name="dueDate" type="date" defaultValue={v.dueDate ?? due} error={f.dueDate} />
        )}
        {docType === "DEBIT_NOTE" ? (
          <SelectField
            label="Adds to invoice" name="originalInvoiceId" defaultValue={v.originalInvoiceId ?? ""} error={f.originalInvoiceId} required
            options={[{ value: "", label: "Select invoice…" }, ...data.issuedInvoices.filter((i) => i.clientId === clientId).map((i) => ({ value: i.id, label: i.invoiceNumber }))]}
          />
        ) : (
          <div className="self-end rounded-md bg-canvas px-3 py-2 text-xs text-ink-muted">
            GST: <strong className="text-ink">{taxType === "NONE" && !data.company.gstRegistered && docType !== "PROFORMA_INVOICE" ? (
              <>No GST — your company GSTIN isn&apos;t set. <a href="/settings" className="text-brand underline">Add it in Settings</a></>
            ) : taxType ? TAX_LABEL[taxType] : client ? "Client state missing — edit the client" : "pick a client"}</strong>
          </div>
        )}
      </fieldset>

      <fieldset className="rounded-lg border border-line p-4">
        <legend className="px-1 text-sm font-medium">Line items</legend>
        {project && project.milestones.some((m) => !m.billed && !usedMilestones.has(m.id)) && (
          <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-ink-muted">Bill a milestone:</span>
            {project.milestones.filter((m) => !m.billed && !usedMilestones.has(m.id)).map((m) => (
              <button key={m.id} type="button" onClick={() => addMilestone(m.id)} className={buttonClass.small}>
                + {m.milestoneName} ({m.remaining && Number(m.remaining) < Number(m.amount) - 0.005 ? `${formatMoney(m.remaining)} left of ${formatMoney(m.amount)}` : formatMoney(m.amount)})
              </button>
            ))}
          </div>
        )}
        <div className="space-y-2">
          <div className="hidden grid-cols-[1fr_80px_60px_120px_100px_70px_110px_28px] gap-2 px-1 text-xs font-medium text-ink-muted lg:grid">
            <span>Description</span><span>SAC</span><span>Qty</span><span>Rate (₹)</span><span>Discount</span><span>GST %</span><span className="text-right">Amount</span><span />
          </div>
          {lines.map((l, i) => {
            const lineTotal = totals && valid(l.unitPrice) ? D(clean(l.quantity) || "0").times(clean(l.unitPrice)).minus(clean(l.discountAmount) || "0") : null;
            return (
              <div key={i} className="grid grid-cols-2 gap-2 rounded-md bg-canvas/60 p-2 lg:grid-cols-[1fr_80px_60px_120px_100px_70px_110px_28px] lg:items-center lg:bg-transparent lg:p-0">
                <input aria-label="Description" value={l.description} onChange={(e) => update(i, { description: e.target.value })} placeholder="What was delivered"
                  className={cn("col-span-2 rounded-md border px-3 py-2 text-sm lg:col-span-1", f[`lines.${i}.description`] ? "border-negative" : "border-line")} />
                <input aria-label="SAC" value={l.sacCode} onChange={(e) => update(i, { sacCode: e.target.value })} className="rounded-md border border-line px-2 py-2 text-sm" />
                <input aria-label="Quantity" value={l.quantity} inputMode="decimal" onChange={(e) => update(i, { quantity: e.target.value })} className="rounded-md border border-line px-2 py-2 text-right text-sm" />
                <MoneyInput aria-label="Rate" value={l.unitPrice} onChange={(e) => update(i, { unitPrice: e.target.value })} placeholder="0.00"
                  className={cn("rounded-md border px-2 py-2 text-right text-sm tabular-nums", f[`lines.${i}.unitPrice`] ? "border-negative" : "border-line")} />
                <MoneyInput aria-label="Discount" value={l.discountAmount} onChange={(e) => update(i, { discountAmount: e.target.value })} placeholder="—" className="rounded-md border border-line px-2 py-2 text-right text-sm" />
                <select aria-label="GST rate" value={l.gstRate} onChange={(e) => update(i, { gstRate: e.target.value })} className="rounded-md border border-line px-2 py-2 text-sm">
                  {RATES.map((r) => <option key={r} value={r}>{r}%</option>)}
                </select>
                <span className="self-center text-right text-sm tabular-nums">{lineTotal ? formatMoney(lineTotal) : "—"}</span>
                <button type="button" aria-label="Remove line" onClick={() => setLines((ls) => (ls.length > 1 ? ls.filter((_, j) => j !== i) : [blank()]))} className="text-ink-muted hover:text-negative">✕</button>
                {l.milestoneId && (() => {
                  const m = project?.milestones.find((x) => x.id === l.milestoneId);
                  const left = m ? Number(m.remaining ?? m.amount) : 0;
                  return (
                    <span className="col-span-2 -mt-1 text-[11px] text-brand-ink lg:col-span-8">
                      Bills milestone{m ? ` · up to ${formatMoney(left)} before GST — bill less if the client pays in parts` : ""}
                    </span>
                  );
                })()}
              </div>
            );
          })}
        </div>
        <button type="button" className={cn(buttonClass.small, "mt-3")} onClick={() => setLines((ls) => [...ls, blank()])}>+ Add line</button>

        <div className="mt-4 ml-auto max-w-xs space-y-1 text-sm">
          {totals ? (
            <>
              <Row k="Taxable value" v={formatMoney(totals.taxableAmount)} />
              {taxType === "INTRA_STATE" && (<><Row k="CGST" v={formatMoney(totals.cgstAmount)} /><Row k="SGST" v={formatMoney(totals.sgstAmount)} /></>)}
              {taxType === "INTER_STATE" && <Row k="IGST" v={formatMoney(totals.igstAmount)} />}
              <div className="flex justify-between border-t border-line pt-1 font-semibold"><span>Total</span><span className="tabular-nums">{formatMoney(totals.totalAmount)}</span></div>
            </>
          ) : (
            <p className="text-right text-ink-muted">Totals appear as you fill in the lines.</p>
          )}
        </div>
      </fieldset>

      <TextArea label="Notes on the invoice (optional)" name="notes" defaultValue={v.notes} />

      <div className="flex flex-wrap gap-2">
        <button type="submit" name="intent" value="submit" className={buttonClass.primary}>Save & send for approval</button>
        <Submit variant="secondary">Save draft</Submit>
        <Link href={v.id ? `/invoices/${v.id}` : "/invoices"} className={buttonClass.secondary}>Cancel</Link>
      </div>
    </form>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return <div className="flex justify-between"><span className="text-ink-muted">{k}</span><span className="tabular-nums">{v}</span></div>;
}
