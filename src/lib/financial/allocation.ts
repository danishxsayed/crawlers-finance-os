import { BusinessError } from "@/lib/errors";
/**
 * Payment allocation and invoice settlement (PRD §8.2, §8.3, §12.2, + TDS).
 *
 * A client may pay ₹98,000 and deduct ₹2,000 TDS on a ₹1,00,000 invoice.
 *   amount_received = 98,000  (hits the bank)
 *   tds_amount      =  2,000  (paid to govt on our behalf; claim via Form 26AS)
 *   gross_amount    = 1,00,000 (this is what settles invoices)
 */
import { D, Decimal, round2, sum, type MoneyInput } from "./money";

export class AllocationError extends BusinessError {}

export function grossPayment(amountReceived: MoneyInput, tdsAmount: MoneyInput = 0): Decimal {
  const received = round2(amountReceived);
  const tds = round2(tdsAmount);
  if (received.lt(0) || tds.lt(0)) throw new AllocationError("Amounts cannot be negative");
  if (received.plus(tds).lte(0)) throw new AllocationError("Payment amount must be greater than zero");
  return received.plus(tds);
}

export interface OpenInvoice {
  id: string;
  invoiceNumber: string;
  invoiceDate: Date;
  balanceDue: MoneyInput;
}

export interface AllocationRequest {
  invoiceId: string;
  amount: MoneyInput;
}

/**
 * Validates requested allocations against the payment and invoice balances.
 * Returns the unallocated remainder (customer credit).
 */
export function validateAllocations(input: {
  paymentAvailable: MoneyInput; // gross − already allocated
  invoices: OpenInvoice[];
  requests: AllocationRequest[];
}): { unallocated: Decimal } {
  const available = round2(input.paymentAvailable);
  const seen = new Set<string>();
  for (const r of input.requests) {
    const amt = round2(r.amount);
    if (amt.lte(0)) throw new AllocationError("Each allocation must be greater than zero");
    if (seen.has(r.invoiceId)) throw new AllocationError("An invoice appears twice in the same allocation");
    seen.add(r.invoiceId);
    const inv = input.invoices.find((i) => i.id === r.invoiceId);
    if (!inv) throw new AllocationError("Invoice is not open for this client");
    if (amt.gt(round2(inv.balanceDue))) {
      throw new AllocationError(
        `Allocation of ${amt.toFixed(2)} exceeds the balance of ${inv.invoiceNumber} (${round2(inv.balanceDue).toFixed(2)})`,
      );
    }
  }
  const total = sum(input.requests.map((r) => round2(r.amount)));
  if (total.gt(available)) {
    throw new AllocationError(
      `Allocations total ${total.toFixed(2)} but only ${available.toFixed(2)} of the payment is available`,
    );
  }
  return { unallocated: available.minus(total) };
}

/** Suggests allocations, oldest invoice first. The user can edit before saving. */
export function suggestAllocations(paymentAvailable: MoneyInput, invoices: OpenInvoice[]): AllocationRequest[] {
  let remaining = round2(paymentAvailable);
  const out: AllocationRequest[] = [];
  const sorted = [...invoices].sort((a, b) => a.invoiceDate.getTime() - b.invoiceDate.getTime());
  for (const inv of sorted) {
    if (remaining.lte(0)) break;
    const bal = round2(inv.balanceDue);
    if (bal.lte(0)) continue;
    const amt = Decimal.min(bal, remaining);
    out.push({ invoiceId: inv.id, amount: amt });
    remaining = remaining.minus(amt);
  }
  return out;
}

export type SettlementStatus = "ISSUED" | "PARTIALLY_PAID" | "PAID" | "OVERDUE";

/**
 * Invoice balance & status after payments and credit notes.
 * Overdue = past due date with a balance (checked against `today`).
 */
export function invoiceSettlement(input: {
  totalAmount: MoneyInput;
  amountPaid: MoneyInput;
  amountCredited: MoneyInput;
  dueDate?: Date | null;
  today: Date;
}): { balanceDue: Decimal; status: SettlementStatus } {
  const total = round2(input.totalAmount);
  const paid = round2(input.amountPaid);
  const credited = round2(input.amountCredited);
  const balanceDue = total.minus(paid).minus(credited);
  if (balanceDue.lt(0)) throw new AllocationError("Invoice would be over-settled");
  if (balanceDue.isZero()) return { balanceDue, status: "PAID" };
  if (input.dueDate && input.today.getTime() > input.dueDate.getTime()) return { balanceDue, status: "OVERDUE" };
  return { balanceDue, status: paid.plus(credited).gt(0) ? "PARTIALLY_PAID" : "ISSUED" };
}

export type AgingBucket = "CURRENT" | "1_30" | "31_60" | "61_90" | "90_PLUS";

export function daysOverdue(dueDate: Date | null | undefined, today: Date): number {
  if (!dueDate) return 0;
  const ms = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) -
    Date.UTC(dueDate.getUTCFullYear(), dueDate.getUTCMonth(), dueDate.getUTCDate());
  return Math.max(0, Math.floor(ms / 86_400_000));
}

export function agingBucket(dueDate: Date | null | undefined, today: Date): AgingBucket {
  const d = daysOverdue(dueDate, today);
  if (d === 0) return "CURRENT";
  if (d <= 30) return "1_30";
  if (d <= 60) return "31_60";
  if (d <= 90) return "61_90";
  return "90_PLUS";
}

export { D };
