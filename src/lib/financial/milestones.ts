/**
 * Milestone amounts entered as a fixed ₹ amount or as a % of the contract value.
 * Percentages are turned into rupees here (and again on the server), rounded to
 * paise. Rounding leftovers (a paisa or two) go to the last % milestone so a
 * 100% plan always adds up exactly to the contract value.
 */
import { BusinessError } from "@/lib/errors";
import { D, Decimal, round2, sum, type MoneyInput } from "./money";

export type MilestoneUnit = "AMOUNT" | "PERCENT";

export interface MilestoneAmountInput {
  unit: MilestoneUnit;
  amount?: MoneyInput | null; // used when unit = AMOUNT
  percentage?: MoneyInput | null; // used when unit = PERCENT, e.g. 30 or 12.5
}

export class MilestoneAmountError extends BusinessError {}

export function resolveMilestoneAmounts(contractValue: MoneyInput, rows: MilestoneAmountInput[]): Decimal[] {
  const contract = round2(contractValue);
  const out = rows.map((r) => {
    if (r.unit === "PERCENT") {
      const p = D(r.percentage ?? 0);
      if (p.lte(0) || p.gt(100)) throw new MilestoneAmountError("Percentage must be more than 0 and at most 100");
      return round2(contract.times(p).dividedBy(100));
    }
    return round2(r.amount ?? 0);
  });
  const pctIdx = rows.map((r, i) => (r.unit === "PERCENT" ? i : -1)).filter((i) => i >= 0);
  if (pctIdx.length > 0) {
    const diff = contract.minus(sum(out));
    // Only absorb rounding noise (≤ 1 paisa per % row), never a real gap.
    if (!diff.isZero() && diff.abs().lte(D("0.01").times(pctIdx.length))) {
      const last = pctIdx[pctIdx.length - 1];
      out[last] = out[last].plus(diff);
    }
  }
  return out;
}

/** Percentage of the contract a rupee amount represents (for display). */
export function percentOf(amount: MoneyInput, contractValue: MoneyInput): Decimal | null {
  const c = D(contractValue);
  if (c.lte(0)) return null;
  return D(amount).dividedBy(c).times(100).toDecimalPlaces(2);
}
