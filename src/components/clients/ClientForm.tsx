"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { saveClientAction } from "@/app/(app)/clients/actions";
import type { ActionState } from "@/lib/actions/result";
import { GST_STATES } from "@/lib/india/states";
import { FormMessage, SelectField, Submit, TextArea, TextField } from "@/components/ui/form";
import { buttonClass } from "@/components/ui";

const COUNTRIES = [
  { value: "IN", label: "India" },
  { value: "US", label: "United States" },
  { value: "GB", label: "United Kingdom" },
  { value: "AE", label: "United Arab Emirates" },
  { value: "SA", label: "Saudi Arabia" },
  { value: "QA", label: "Qatar" },
  { value: "AU", label: "Australia" },
  { value: "CA", label: "Canada" },
  { value: "SG", label: "Singapore" },
  { value: "DE", label: "Germany" },
];

export function ClientForm({ initial }: { initial?: Record<string, string> }) {
  const [state, action] = useActionState<ActionState, FormData>(saveClientAction, undefined);
  const v: Record<string, string> = { country: "IN", clientType: "BUSINESS", gstTreatment: "REGISTERED", currency: "INR", ...initial, ...state?.values };
  const f = state?.fields ?? {};
  const [country, setCountry] = useState(v.country);
  const india = country === "IN";
  // Re-mount inputs with the submitted values after an error so nothing is lost.
  const k = JSON.stringify(state?.values ?? {}).length;

  return (
    <form action={action} key={k} className="max-w-3xl space-y-6">
      {v.id && <input type="hidden" name="id" value={v.id} />}
      <FormMessage error={state?.error} />

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <TextField label="Client name" name="clientName" defaultValue={v.clientName} error={f.clientName} required autoFocus />
        <TextField label="Company name" name="companyName" defaultValue={v.companyName} error={f.companyName} />
        <TextField label="Email" name="email" type="email" defaultValue={v.email} error={f.email} />
        <TextField label="Phone" name="phone" defaultValue={v.phone} error={f.phone} />
        <SelectField
          label="Client type"
          name="clientType"
          defaultValue={v.clientType}
          error={f.clientType}
          options={[
            { value: "BUSINESS", label: "Business" },
            { value: "INDIVIDUAL", label: "Individual" },
            { value: "GOVERNMENT", label: "Government" },
            { value: "INTERNATIONAL_BUSINESS", label: "International business" },
          ]}
        />
        <SelectField label="Country" name="country" defaultValue={v.country} error={f.country} options={COUNTRIES} onChange={(e) => setCountry(e.target.value)} />
      </fieldset>

      <fieldset className="rounded-lg border border-line p-4">
        <legend className="px-1 text-sm font-medium">GST</legend>
        <div className="grid gap-4 sm:grid-cols-3">
          <SelectField
            label="GST treatment"
            name="gstTreatment"
            defaultValue={india ? (v.gstTreatment === "EXPORT_LUT" ? "REGISTERED" : v.gstTreatment) : "EXPORT_LUT"}
            key={"gt" + country}
            error={f.gstTreatment}
            options={
              india
                ? [
                    { value: "REGISTERED", label: "Registered (has GSTIN)" },
                    { value: "UNREGISTERED", label: "Unregistered" },
                    { value: "SEZ", label: "SEZ unit" },
                  ]
                : [{ value: "EXPORT_LUT", label: "Export of services (LUT)" }]
            }
          />
          {india && (
            <>
              <SelectField
                label="State"
                name="stateCode"
                defaultValue={v.stateCode ?? ""}
                error={f.stateCode}
                hint="Karnataka → CGST+SGST, other states → IGST"
                options={[{ value: "", label: "Select state…" }, ...GST_STATES.map((s) => ({ value: s.code, label: `${s.name} (${s.code})` }))]}
              />
              <TextField label="GSTIN" name="gstin" defaultValue={v.gstin} error={f.gstin} placeholder="29ABCDE1234F1Z5" className="uppercase" />
            </>
          )}
          {!india && <p className="self-center text-sm text-ink-muted sm:col-span-2">No GST is charged on exports under LUT.</p>}
        </div>
      </fieldset>

      <TextArea label="Billing address" name="billingAddress" defaultValue={v.billingAddress} error={f.billingAddress} />
      <TextArea label="Notes" name="notes" defaultValue={v.notes} error={f.notes} />

      <div className="flex gap-2">
        <Submit>{v.id ? "Save changes" : "Create client"}</Submit>
        <Link href={v.id ? `/clients/${v.id}` : "/clients"} className={buttonClass.secondary}>Cancel</Link>
      </div>
    </form>
  );
}
