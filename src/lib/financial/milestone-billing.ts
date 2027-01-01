/**
 * How much of a milestone has been billed and paid.
 *
 * A milestone (e.g. "Design approval ₹1,37,500") can be billed over several
 * invoices — the client may want ₹55,000 now and the rest later — and each invoice
 * may itself be part-paid. Everything here is before GST, in the milestone's terms:
 * an invoice line's paid share = line taxable × (invoice paid ÷ invoice total).
 */
import Decimal from "decimal.js";
import { round2 } from "@/lib/financial/money";

export type MilestoneInvoiceLine = {
  taxableAmount: Decimal.Value;
  invoice: {
    id: string; invoiceNumber: string | null; status: string; documentType: string;
    totalAmount: Decimal.Value; amountPaid: Decimal.Value; amountCredited: Decimal.Value;
  };
};

export type MilestoneBillingState = "NOT_BILLED" | "NOT_ISSUED" | "PART_BILLED" | "BILLED_UNPAID" | "PART_PAID" | "OVERDUE" | "PAID";

/** Invoices that bill a milestone (proformas are quotes; cancelled ones don't count). */
export const BILLING_TYPES = ["TAX_INVOICE", "ADVANCE_INVOICE", "FINAL_INVOICE"];
const live = (l: MilestoneInvoiceLine) => l.invoice.status !== "CANCELLED" && BILLING_TYPES.includes(l.invoice.documentType);

export function milestoneBilling(amount: Decimal.Value, lines: MilestoneInvoiceLine[]) {
  const total = round2(amount);
  const rows = lines.filter(live).map((l) => {
    const taxable = round2(l.taxableAmount);
    const invTotal = new Decimal(l.invoice.totalAmount);
    const share = (x: Decimal.Value) => (invTotal.gt(0) ? round2(taxable.mul(x).div(invTotal)) : new Decimal(0));
    const issued = !["DRAFT", "PENDING_APPROVAL"].includes(l.invoice.status);
    const credited = share(l.invoice.amountCredited);
    return {
      invoiceId: l.invoice.id, invoiceNumber: l.invoice.invoiceNumber, status: l.invoice.status, issued,
      billed: taxable.minus(credited), paid: issued ? Decimal.min(share(l.invoice.amountPaid), taxable.minus(credited)) : new Decimal(0),
    };
  });
  const sum = (f: (r: (typeof rows)[number]) => Decimal) => rows.reduce((a, r) => a.plus(f(r)), new Decimal(0));
  const billed = sum((r) => r.billed);            // on invoices (issued or not), after credit notes
  const billedIssued = sum((r) => (r.issued ? r.billed : new Decimal(0)));
  const paid = sum((r) => r.paid);
  const toBill = Decimal.max(total.minus(billed), 0);
  const fullyBilled = toBill.lte(0.01);

  let state: MilestoneBillingState;
  if (rows.length === 0) state = "NOT_BILLED";
  else if (billedIssued.eq(0)) state = "NOT_ISSUED";
  else if (fullyBilled && paid.gte(total.minus(0.01))) state = "PAID";
  else if (rows.some((r) => r.status === "OVERDUE")) state = "OVERDUE";
  else if (paid.gt(0)) state = "PART_PAID";
  else if (!fullyBilled) state = "PART_BILLED";
  else state = "BILLED_UNPAID";

  return {
    amount: total, billed, paid, toBill, fullyBilled,
    /** Billed and issued but not yet received. */
    dueOnInvoices: Decimal.max(billedIssued.minus(paid), 0),
    fullyPaid: state === "PAID",
    invoices: rows,
    state,
  };
}

export const BILLING_LABEL: Record<MilestoneBillingState, string> = {
  NOT_BILLED: "Not billed", NOT_ISSUED: "Invoice not issued yet", PART_BILLED: "Part billed", BILLED_UNPAID: "Billed, unpaid",
  PART_PAID: "Part paid", OVERDUE: "Overdue", PAID: "Paid",
};
