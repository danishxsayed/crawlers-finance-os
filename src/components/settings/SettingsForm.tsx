"use client";

import { useActionState } from "react";
import { saveSettingsAction } from "@/app/(app)/settings/actions";
import type { ActionState } from "@/lib/actions/result";
import { GST_STATES } from "@/lib/india/states";
import { FormMessage, SelectField, Submit, TextArea, TextField } from "@/components/ui/form";

export function SettingsForm({ initial, readOnly }: { initial: Record<string, string>; readOnly: boolean }) {
  const [state, action] = useActionState<ActionState, FormData>(saveSettingsAction, undefined);
  const v = { ...initial, ...state?.values };
  const f = state?.fields ?? {};
  return (
    <form action={action} className="max-w-4xl space-y-6">
      <FormMessage error={state?.error} message={state?.message} />
      <fieldset disabled={readOnly} className="space-y-6">
        <section className="rounded-lg border border-line bg-surface p-5">
          <h2 className="mb-4 font-medium">Company (printed on invoices)</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Short name" name="name" defaultValue={v.name} error={f.name} required />
            <TextField label="Registered name" name="legalName" defaultValue={v.legalName} error={f.legalName} required />
            <TextField label="GSTIN" name="gstin" defaultValue={v.gstin} error={f.gstin} className="uppercase" hint="Leave empty if not GST registered (invoices then carry no GST)" />
            <SelectField label="State of registered office" name="stateCode" defaultValue={v.stateCode} error={f.stateCode} options={GST_STATES.map((s) => ({ value: s.code, label: `${s.name} (${s.code})` }))} />
            <TextField label="PAN" name="pan" defaultValue={v.pan} error={f.pan} className="uppercase" />
            <TextField label="CIN" name="registrationNumber" defaultValue={v.registrationNumber} error={f.registrationNumber} />
            <TextArea label="Registered address" name="address" defaultValue={v.address} className="sm:col-span-2" />
            <TextField label="Accounts email" name="email" defaultValue={v.email} />
            <TextField label="Phone" name="phone" defaultValue={v.phone} />
            <TextField label="Website" name="website" defaultValue={v.website} />
            <TextField label="Signatory line" name="signatoryName" defaultValue={v.signatoryName} hint="e.g. Authorised Signatory" />
          </div>
        </section>

        <section className="rounded-lg border border-line bg-surface p-5">
          <h2 className="mb-4 font-medium">Invoices</h2>
          <div className="grid gap-4 sm:grid-cols-3">
            <TextField label="Default SAC code" name="defaultSacCode" defaultValue={v.defaultSacCode} error={f.defaultSacCode} hint="998314 = IT design & development" />
            <SelectField label="Default GST rate" name="defaultGstRate" defaultValue={v.defaultGstRate} options={["0", "5", "12", "18", "28"].map((r) => ({ value: r, label: `${r}%` }))} />
            <TextField label="Payment terms (days)" name="defaultPaymentTermsDays" type="number" min={0} max={180} defaultValue={v.defaultPaymentTermsDays} error={f.defaultPaymentTermsDays} />
            <TextField label="LUT number (exports)" name="lutNumber" defaultValue={v.lutNumber} hint="Printed on zero-rated export invoices" />
            <TextArea label="Bank details (printed on every invoice)" name="bankDetails" defaultValue={v.bankDetails} rows={4} className="sm:col-span-2" placeholder={"Account Name: …\nAccount No: …\nBank Name: …\nIFSC Code: …"} />
            <TextField label="UPI ID for the pay QR" name="upiId" defaultValue={v.upiId} error={f.upiId} hint="Invoices get a scan-to-pay QR for the balance due" />
            <TextArea label="Terms & conditions" name="invoiceTerms" defaultValue={v.invoiceTerms} rows={4} className="sm:col-span-3" />
          </div>
        </section>

        <section className="rounded-lg border border-line bg-surface p-5">
          <h2 className="mb-4 font-medium">Approvals</h2>
          <TextField label="Expenses at or above this need founder approval (₹)" name="expenseApprovalThreshold" money defaultValue={v.expenseApprovalThreshold} error={f.expenseApprovalThreshold} className="max-w-sm" />
        </section>

        <section className="rounded-lg border border-line bg-surface p-5">
          <h2 className="mb-2 font-medium">Advances</h2>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="nonRefundableAdvance" value="1" defaultChecked={v.nonRefundableAdvance !== "0"} className="mt-0.5 accent-[#f5016c]" />
            <span>
              Advances are non-refundable — count an advance as <strong>earned as soon as the client pays it</strong>.
              <span className="block text-xs text-ink-muted">Untick to hold advances until the final delivery is confirmed. Paid advances still held are earned when you save with this ticked.</span>
            </span>
          </label>
        </section>
      </fieldset>
      {!readOnly && <Submit>Save settings</Submit>}
    </form>
  );
}
