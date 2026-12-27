import { BusinessError } from "@/lib/errors";
/**
 * Revenue recognition — "We earn money when we finish work, not when we send
 * a bill or the client pays." (docs/HOW_WE_COUNT_MONEY.md)
 *
 * Rule 1  Fixed-price projects: a milestone's amount is earned when the PM marks
 *         it complete AND the founder / finance manager confirms it.
 * Rule 2  Advance (billing-only milestone) is a deposit. It is held, and earned
 *         together with the final milestone.
 * Rule 3  Monthly services: each month's fee is earned at the end of that month.
 * Rule 4  Cancelled project: confirmed milestones stay earned; unearned advance
 *         is either refunded or kept as a cancellation fee (founder decides).
 * Rule 5  Profit = earned revenue − project costs. Never cash received.
 *
 * These functions are pure: they decide WHAT revenue entries to write. The
 * service layer writes them inside a DB transaction with an audit log.
 */
import { D, Decimal, round2, sum, type MoneyInput } from "./money";

export type MilestoneStatus = "PENDING" | "COMPLETED" | "CONFIRMED" | "CANCELLED";

export interface MilestoneLike {
  id: string;
  milestoneName: string;
  amount: MoneyInput;
  isBillingOnly: boolean;
  isFinal: boolean;
  status: MilestoneStatus;
}

export interface RevenueEntryDraft {
  source: "MILESTONE" | "ADVANCE_RELEASE" | "SERVICE_MONTH" | "CANCELLATION";
  milestoneId?: string;
  serviceMonth?: Date;
  earnedOn: Date;
  amount: Decimal;
  note: string;
}

export class RevenueRuleError extends BusinessError {}

/** Revised contract value = original + APPROVED variations only (PRD §5.5). */
export function revisedContractValue(
  original: MoneyInput,
  variations: { amount: MoneyInput; status: string }[],
): Decimal {
  const approved = variations.filter((v) => v.status === "APPROVED").map((v) => v.amount);
  return round2(D(original).plus(sum(approved)));
}

/**
 * Checks a milestone plan before a project goes Active.
 * Milestones must add up to the revised contract value and have exactly one final milestone.
 */
export function validateMilestonePlan(milestones: MilestoneLike[], contractValue: MoneyInput) {
  const problems: string[] = [];
  const active = milestones.filter((m) => m.status !== "CANCELLED");
  const total = sum(active.map((m) => m.amount));
  if (!total.equals(round2(contractValue))) {
    problems.push(
      `Milestones add up to ${total.toFixed(2)} but the contract value is ${round2(contractValue).toFixed(2)}`,
    );
  }
  const finals = active.filter((m) => m.isFinal);
  if (finals.length !== 1) problems.push("Exactly one milestone must be marked as final delivery");
  if (finals.some((m) => m.isBillingOnly)) problems.push("The final milestone cannot be billing-only");
  if (active.some((m) => D(m.amount).lte(0))) problems.push("Every milestone amount must be positive");
  return { ok: problems.length === 0, problems, total };
}

/** PM marks work done. Does NOT earn revenue yet. */
export function assertCanMarkComplete(m: MilestoneLike) {
  if (m.isBillingOnly) throw new RevenueRuleError("An advance is not work and cannot be marked complete");
  if (m.status !== "PENDING") throw new RevenueRuleError(`Milestone is ${m.status}, expected PENDING`);
}

/**
 * Founder / finance manager confirms a completed milestone.
 * Returns the revenue entries to post.
 */
export function revenueOnConfirmation(
  milestones: MilestoneLike[],
  milestoneId: string,
  confirmedOn: Date,
): RevenueEntryDraft[] {
  const m = milestones.find((x) => x.id === milestoneId);
  if (!m) throw new RevenueRuleError("Milestone not found");
  if (m.isBillingOnly) throw new RevenueRuleError("An advance is earned automatically with the final milestone");
  if (m.status !== "COMPLETED") {
    throw new RevenueRuleError(`Only COMPLETED milestones can be confirmed (this one is ${m.status})`);
  }

  const entries: RevenueEntryDraft[] = [
    {
      source: "MILESTONE",
      milestoneId: m.id,
      earnedOn: confirmedOn,
      amount: round2(m.amount),
      note: `Milestone confirmed: ${m.milestoneName}`,
    },
  ];

  if (m.isFinal) {
    const openWork = milestones.filter(
      (x) => x.id !== m.id && !x.isBillingOnly && x.status !== "CONFIRMED" && x.status !== "CANCELLED",
    );
    if (openWork.length > 0) {
      throw new RevenueRuleError(
        `Confirm these milestones before final delivery: ${openWork.map((x) => x.milestoneName).join(", ")}`,
      );
    }
    for (const adv of milestones.filter((x) => x.isBillingOnly && x.status !== "CANCELLED" && x.status !== "CONFIRMED")) {
      entries.push({
        source: "ADVANCE_RELEASE",
        milestoneId: adv.id,
        earnedOn: confirmedOn,
        amount: round2(adv.amount),
        note: `Advance earned on final delivery: ${adv.milestoneName}`,
      });
    }
  }
  return entries;
}

/** First day of a month in UTC. */
export function monthStart(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
}

/** Last day of a month in UTC. */
export function monthEnd(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
}

/**
 * Rule 3: monthly retainers. Returns entries for every fully-served month up to
 * `asOf` that has not been recognised yet.
 */
export function serviceMonthsToRecognise(input: {
  startDate: Date;
  endDate?: Date | null;
  monthlyFee: MoneyInput;
  alreadyRecognised: Date[]; // serviceMonth values already in the ledger
  asOf: Date;
}): RevenueEntryDraft[] {
  const done = new Set(input.alreadyRecognised.map((d) => monthStart(d).getTime()));
  const out: RevenueEntryDraft[] = [];
  let cursor = monthStart(input.startDate);
  const last = input.endDate ? monthStart(input.endDate) : null;
  while (true) {
    const end = monthEnd(cursor);
    if (end.getTime() > input.asOf.getTime()) break;
    if (last && cursor.getTime() > last.getTime()) break;
    if (!done.has(cursor.getTime())) {
      out.push({
        source: "SERVICE_MONTH",
        serviceMonth: cursor,
        earnedOn: end,
        amount: round2(input.monthlyFee),
        note: `Service month ${cursor.toISOString().slice(0, 7)}`,
      });
    }
    cursor = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1));
  }
  return out;
}

/**
 * Rule 4: on cancellation, the founder chooses to KEEP the unearned advance
 * (becomes earned as a cancellation fee) or REFUND it (no revenue; a refund
 * transaction is recorded separately).
 */
export function revenueOnCancellation(input: {
  advanceHeld: MoneyInput;
  decision: "KEEP" | "REFUND";
  cancelledOn: Date;
}): RevenueEntryDraft[] {
  const held = round2(input.advanceHeld);
  if (input.decision === "REFUND" || held.lte(0)) return [];
  return [
    {
      source: "CANCELLATION",
      earnedOn: input.cancelledOn,
      amount: held,
      note: "Unearned advance kept as cancellation fee",
    },
  ];
}

/**
 * The five numbers for one project (dashboard / project page).
 * All inputs in base currency.
 */
export function projectMoneySummary(input: {
  originalContractValue: MoneyInput;
  variations: { amount: MoneyInput; status: string }[];
  earned: MoneyInput; // SUM(revenue_entries.amount_base)
  invoiced: MoneyInput; // issued invoices + debit notes − credit notes (no proformas)
  received: MoneyInput; // gross payments for the project (incl. TDS deducted by client)
  costs: MoneyInput; // SUM(expense_allocations) for the project
}) {
  const revised = revisedContractValue(input.originalContractValue, input.variations);
  const earned = round2(input.earned);
  const invoiced = round2(input.invoiced);
  const received = round2(input.received);
  const costs = round2(input.costs);
  const profit = earned.minus(costs);
  return {
    originalContractValue: round2(input.originalContractValue),
    approvedVariations: revised.minus(round2(input.originalContractValue)),
    revisedContractValue: revised,
    earned,
    invoiced,
    received,
    clientOwes: Decimal.max(invoiced.minus(received), 0),
    /** Billed for work not yet done (contract liability). */
    billedAheadOfWork: Decimal.max(invoiced.minus(earned), 0),
    /** Cash actually in hand for work not yet done. */
    advanceHeld: Decimal.min(Decimal.max(invoiced.minus(earned), 0), received),
    yetToEarn: Decimal.max(revised.minus(earned), 0),
    costs,
    actualProfit: profit,
    profitMargin: earned.isZero() ? null : round2(profit.dividedBy(earned).times(100)),
  };
}
