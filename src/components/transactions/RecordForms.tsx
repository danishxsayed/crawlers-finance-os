"use client";

import { MoneyInput } from "@/components/ui/MoneyInput";

import { useState } from "react";
import { transactionCommand } from "@/app/(app)/transactions/actions";
import { ActionForm } from "@/components/ui/ActionForm";
import { Submit } from "@/components/ui/form";

const TYPES = [
  { value: "OWNER_CONTRIBUTION", label: "Owner contribution (money in)", dir: "IN" },
  { value: "LOAN_RECEIVED", label: "Loan received (money in)", dir: "IN" },
  { value: "OTHER_INCOME", label: "Other income — interest, refund received (in)", dir: "IN" },
  { value: "FOUNDER_WITHDRAWAL", label: "Founder withdrawal (money out)", dir: "OUT", restricted: true },
  { value: "LOAN_REPAYMENT", label: "Loan repayment — principal (out)", dir: "OUT" },
  { value: "REFUND", label: "Refund to a client (out)", dir: "OUT" },
  { value: "OTHER_EXPENSE", label: "Other money out (use Expenses for normal costs)", dir: "OUT" },
];
const input = "mt-1 w-full rounded-md border border-line px-3 py-2 text-sm";

export function RecordTransactionForm(props: {
  accounts: { id: string; accountName: string }[];
  clients: { id: string; clientName: string }[];
  credits: { id: string; clientId: string; receiptNumber: string; unallocatedAmount: string }[];
  canRestricted: boolean;
  today: string;
}) {
  const [type, setType] = useState("OWNER_CONTRIBUTION");
  const [clientId, setClientId] = useState("");
  const credits = props.credits.filter((c) => c.clientId === clientId);
  return (
    <ActionForm action={transactionCommand} hidden={{ command: "record" }} inline={false}>
      <label className="block text-sm">Type
        <select name="transactionType" value={type} onChange={(e) => setType(e.target.value)} className={input}>
          {TYPES.filter((t) => !t.restricted || props.canRestricted).map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>
      </label>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block text-sm">Account
          <select name="financialAccountId" className={input}>{props.accounts.map((a) => <option key={a.id} value={a.id}>{a.accountName}</option>)}</select>
        </label>
        <label className="block text-sm">Date<input type="date" name="transactionDate" defaultValue={props.today} max={props.today} required className={input} /></label>
        <label className="block text-sm">Amount (₹)<MoneyInput name="amount" required className={input} placeholder="50,000" /></label>
      </div>
      {type === "REFUND" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm">Client
            <select name="clientId" value={clientId} onChange={(e) => setClientId(e.target.value)} required className={input}>
              <option value="">Select client…</option>
              {props.clients.map((c) => <option key={c.id} value={c.id}>{c.clientName}</option>)}
            </select>
          </label>
          <label className="block text-sm">From unapplied credit (optional)
            <select name="paymentId" className={input}>
              <option value="">— not from a payment —</option>
              {credits.map((c) => <option key={c.id} value={c.id}>{c.receiptNumber} (₹{Number(c.unallocatedAmount).toLocaleString("en-IN")} unapplied)</option>)}
            </select>
          </label>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block text-sm sm:col-span-2">Description<input name="description" required className={input} placeholder="e.g. Working capital loan from HDFC" /></label>
        <label className="block text-sm">{type === "FOUNDER_WITHDRAWAL" ? "Founder" : "Other party"}<input name="counterparty" className={input} placeholder={type.startsWith("LOAN") ? "Lender" : ""} /></label>
      </div>
      <label className="block text-sm">Reference (UTR / cheque)<input name="reference" className={input} /></label>
      <Submit>Record</Submit>
    </ActionForm>
  );
}

export function TransferForm({ accounts, today }: { accounts: { id: string; accountName: string }[]; today: string }) {
  return (
    <ActionForm action={transactionCommand} hidden={{ command: "transfer" }} inline={false}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm">From<select name="fromAccountId" className={input}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.accountName}</option>)}</select></label>
        <label className="block text-sm">To<select name="toAccountId" defaultValue={accounts[1]?.id} className={input}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.accountName}</option>)}</select></label>
        <label className="block text-sm">Date<input type="date" name="transactionDate" defaultValue={today} max={today} required className={input} /></label>
        <label className="block text-sm">Amount (₹)<MoneyInput name="amount" required className={input} /></label>
      </div>
      <input name="reference" placeholder="Reference (optional)" className={input} />
      <p className="text-xs text-ink-muted">Moving money between your own accounts is not income or expense.</p>
      <Submit>Record transfer</Submit>
    </ActionForm>
  );
}
