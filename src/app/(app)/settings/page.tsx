import { MoneyInput } from "@/components/ui/MoneyInput";
import { requireActor } from "@/lib/auth/context";
import { can } from "@/lib/permissions";
import { ensureDefaultAccounts, getCompanyProfile } from "@/modules/settings/settings.service";
import { Card, Money, PageHeader } from "@/components/ui";
import { Submit } from "@/components/ui/form";
import { ActionForm } from "@/components/ui/ActionForm";
import { accountBalances } from "@/modules/transactions/transaction.service";
import { transactionCommand } from "../transactions/actions";
import { signatureCommand } from "./actions";

const ACCOUNT_TYPES = [["CURRENT", "Current account"], ["SAVINGS", "Savings account"], ["CASH", "Cash"], ["PAYMENT_GATEWAY", "Payment gateway"], ["OTHER", "Other"]];
import { SettingsForm } from "@/components/settings/SettingsForm";

export const dynamic = "force-dynamic";
const s = (x: unknown) => (x == null ? "" : String(x));

export default async function SettingsPage() {
  const actor = await requireActor("settings.view");
  await ensureDefaultAccounts(actor.companyId);
  const [{ company: c, settings: st }, balances] = await Promise.all([
    getCompanyProfile(actor.companyId),
    accountBalances(actor.companyId),
  ]);
  const readOnly = !can(actor, "settings.manage");
  return (
    <div className="space-y-6">
      <PageHeader title="Settings" subtitle={readOnly ? "Only the founder can change these." : "Company details used on invoices and receipts."} />
      <SettingsForm
        readOnly={readOnly}
        initial={{
          name: c.name, legalName: c.legalName, gstin: s(c.gstin), stateCode: c.stateCode, pan: s(c.pan), registrationNumber: s(c.registrationNumber),
          address: s(c.address), email: s(c.email), phone: s(c.phone), website: s(c.website), signatoryName: s(st.signatoryName),
          defaultSacCode: st.defaultSacCode, defaultGstRate: String(Number(st.defaultGstRate.toString())), defaultPaymentTermsDays: String(st.defaultPaymentTermsDays),
          lutNumber: s(st.lutNumber), bankDetails: s(st.bankDetails), upiId: s(st.upiId), invoiceTerms: s(st.invoiceTerms), expenseApprovalThreshold: st.expenseApprovalThreshold.toString(), nonRefundableAdvance: st.nonRefundableAdvance ? "1" : "0",
        }}
      />
      <Card title="Authorised signature" className="max-w-4xl">
        <p className="text-sm text-ink-muted">Printed at the bottom of every invoice, credit note and receipt. Use a PNG with a transparent background for the cleanest look.</p>
        <div className="mt-3 flex flex-wrap items-start gap-6">
          <div className="flex h-28 w-64 items-center justify-center rounded-md border border-dashed border-line bg-white p-2">
            {st.signatureImage && st.signatureMime ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img alt="Authorised signature" className="max-h-full max-w-full object-contain" src={`data:${st.signatureMime};base64,${Buffer.from(st.signatureImage).toString("base64")}`} />
            ) : (
              <span className="text-xs text-ink-muted">No signature yet — PDFs show a blank line to sign by hand</span>
            )}
          </div>
          {!readOnly && (
            <div className="space-y-3 text-sm">
              <ActionForm action={signatureCommand} hidden={{ command: "save" }}>
                <input type="file" name="file" accept="image/png,image/jpeg" className="block text-sm file:mr-3 file:rounded-md file:border file:border-line file:bg-surface file:px-3 file:py-1.5" />
                <label className="mt-2 flex items-center gap-2">
                  <input type="checkbox" name="hasText" value="1" defaultChecked={st.signatureHasText} />
                  The image already shows the company name and designation (e.g. stamp with “For … / Director”)
                </label>
                <div className="mt-2"><Submit variant="small">{st.signatureImage ? "Save" : "Upload signature"}</Submit></div>
              </ActionForm>
              {st.signatureImage && (
                <ActionForm action={signatureCommand} hidden={{ command: "remove" }}>
                  <Submit variant="small">Remove signature</Submit>
                </ActionForm>
              )}
            </div>
          )}
        </div>
      </Card>
      <Card title="Money accounts" className="max-w-4xl">
        <ul className="divide-y divide-line text-sm">
          {balances.map((a) => (
            <li key={a.id} className="py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className={a.status === "ARCHIVED" ? "text-ink-muted line-through" : "font-medium"}>{a.accountName}
                  <span className="ml-2 text-xs font-normal text-ink-muted">{a.accountType.replace("_", " ").toLowerCase()}{a.notes && ` · ${a.notes}`}</span></span>
                <span className="tabular-nums">Balance <Money value={a.balance} tone="auto" /></span>
              </div>
              {!readOnly && (
                <details className="mt-2">
                  <summary className="cursor-pointer text-xs text-brand-ink">Edit opening balance / details</summary>
                  <ActionForm action={transactionCommand} hidden={{ command: "saveAccount", accountId: a.id }} className="mt-2">
                    <input name="accountName" defaultValue={a.accountName} required className="rounded border border-line px-2 py-1 text-sm" aria-label="Name" />
                    <select name="accountType" defaultValue={a.accountType} className="rounded border border-line px-2 py-1 text-sm">{ACCOUNT_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                    <MoneyInput allowNegative name="openingBalance" defaultValue={a.openingBalance.toString()} className="w-32 rounded border border-line px-2 py-1 text-right text-sm" aria-label="Opening balance" />
                    <input type="date" name="openingDate" defaultValue={a.openingDate.toISOString().slice(0, 10)} className="rounded border border-line px-2 py-1 text-sm" aria-label="Opening date" />
                    <input name="notes" defaultValue={a.notes ?? ""} placeholder="Bank, last 4 digits" className="rounded border border-line px-2 py-1 text-sm" />
                    <Submit variant="small">Save</Submit>
                  </ActionForm>
                  <ActionForm action={transactionCommand} hidden={{ command: "archiveAccount", accountId: a.id, archived: a.status === "ARCHIVED" ? "0" : "1" }} className="mt-2">
                    <Submit variant="small">{a.status === "ARCHIVED" ? "Restore" : "Archive"}</Submit>
                  </ActionForm>
                </details>
              )}
            </li>
          ))}
        </ul>
        {!readOnly && (
          <details className="mt-4 rounded-md border border-line p-3">
            <summary className="cursor-pointer text-sm font-medium">+ Add account</summary>
            <ActionForm action={transactionCommand} hidden={{ command: "saveAccount" }} className="mt-3">
              <input name="accountName" required placeholder="e.g. ICICI Savings" className="rounded border border-line px-2 py-1.5 text-sm" />
              <select name="accountType" className="rounded border border-line px-2 py-1.5 text-sm">{ACCOUNT_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              <MoneyInput allowNegative name="openingBalance" placeholder="Opening balance" defaultValue="0" className="w-36 rounded border border-line px-2 py-1.5 text-right text-sm" />
              <input type="date" name="openingDate" defaultValue="2026-04-01" className="rounded border border-line px-2 py-1.5 text-sm" />
              <input name="notes" placeholder="Bank, last 4 digits" className="rounded border border-line px-2 py-1.5 text-sm" />
              <Submit variant="small">Add</Submit>
            </ActionForm>
          </details>
        )}
        <p className="mt-3 text-xs text-ink-muted">Set each account&apos;s balance on the day you start using Finance OS (e.g. 1 April 2026). Everything after that is calculated from transactions. Never store full account numbers here.</p>
      </Card>
    </div>
  );
}
