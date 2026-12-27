import { BusinessError } from "@/lib/errors";
/**
 * Splitting a shared expense across projects / overhead (PRD §9.5).
 * Rows always add up exactly to the expense amount: any rounding paisa goes to
 * the last row.
 */
import { D, Decimal, round2, sum, type MoneyInput } from "./money";

export class ExpenseAllocationError extends BusinessError {}

export interface SplitInput {
  projectId: string | null; // null = company overhead
  percentage?: MoneyInput;
  amount?: MoneyInput;
}

export interface SplitRow {
  projectId: string | null;
  percentage: Decimal | null;
  amount: Decimal;
}

export function splitExpense(total: MoneyInput, splits: SplitInput[]): SplitRow[] {
  const amount = round2(total);
  if (amount.lte(0)) throw new ExpenseAllocationError("Expense amount must be greater than zero");
  if (splits.length === 0) return [{ projectId: null, percentage: null, amount }];

  const byPct = splits.every((s) => s.percentage !== undefined && s.amount === undefined);
  const byAmt = splits.every((s) => s.amount !== undefined && s.percentage === undefined);
  if (!byPct && !byAmt) throw new ExpenseAllocationError("Use either percentages or fixed amounts, not both");

  if (byPct) {
    const pctTotal = sum(splits.map((s) => s.percentage!));
    if (!pctTotal.equals(100)) throw new ExpenseAllocationError(`Percentages add up to ${pctTotal}, not 100`);
    const rows: SplitRow[] = splits.map((s) => ({
      projectId: s.projectId,
      percentage: D(s.percentage!),
      amount: round2(amount.times(D(s.percentage!)).dividedBy(100)),
    }));
    const diff = amount.minus(sum(rows.map((r) => r.amount)));
    rows[rows.length - 1].amount = rows[rows.length - 1].amount.plus(diff);
    return rows;
  }

  const rows: SplitRow[] = splits.map((s) => ({ projectId: s.projectId, percentage: null, amount: round2(s.amount!) }));
  if (rows.some((r) => r.amount.lte(0))) throw new ExpenseAllocationError("Each split must be greater than zero");
  const allocated = sum(rows.map((r) => r.amount));
  if (!allocated.equals(amount)) {
    throw new ExpenseAllocationError(`Splits add up to ${allocated.toFixed(2)}, not ${amount.toFixed(2)}`);
  }
  return rows;
}
