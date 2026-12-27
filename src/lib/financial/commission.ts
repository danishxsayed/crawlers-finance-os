/**
 * Middleman (agent) commission — pure rules, no database.
 *
 * The client price already includes the agent's commission:
 *   our price ₹10,000 + agent 30% = client price ₹13,000 (commission ₹3,000).
 * The agent is paid out of what the client actually pays, never in advance:
 *   PROPORTIONAL     client has paid 30% → agent is due 30% of his commission (default)
 *   STEPS            custom: "when the client has paid ≥ X%, the agent is due Y%"
 *   ON_FULL_PAYMENT  nothing until the client has paid everything
 * All percentages are of amounts excluding GST.
 */
import { D, Decimal, round2, type MoneyInput } from "./money";

export type CommissionMode = "PERCENT" | "AMOUNT";
export type PayoutRule = "PROPORTIONAL" | "STEPS" | "ON_FULL_PAYMENT";
export interface PayoutStep { atPercent: MoneyInput; payPercent: MoneyInput }

/**
 * Split a client price into our price and the agent's commission.
 * PERCENT: rate is % added on top of OUR price, so commission = price × r / (100 + r).
 */
export function splitClientPrice(clientPrice: MoneyInput, mode: CommissionMode, value: MoneyInput) {
  const price = D(clientPrice);
  const v = D(value);
  if (price.lte(0)) throw new Error("Client price must be positive");
  let commission: Decimal;
  if (mode === "PERCENT") {
    if (v.lte(0) || v.gt(100)) throw new Error("Commission % must be between 0 and 100");
    commission = round2(price.times(v).dividedBy(D(100).plus(v)));
  } else {
    if (v.lte(0) || v.gte(price)) throw new Error("Commission must be more than 0 and less than the client price");
    commission = round2(v);
  }
  return { commission, ourPrice: price.minus(commission) };
}

/** Client price for a quote: our price plus the agent's % or ₹ on top. */
export function clientPriceFor(ourPrice: MoneyInput, mode: CommissionMode, value: MoneyInput) {
  const p = D(ourPrice);
  return round2(mode === "PERCENT" ? p.plus(p.times(D(value)).dividedBy(100)) : p.plus(D(value)));
}

export function validateSteps(steps: PayoutStep[]): string | null {
  if (!steps.length) return "Add at least one step";
  let lastAt = D(-1);
  let lastPay = D(0);
  for (const s of steps) {
    const at = D(s.atPercent);
    const pay = D(s.payPercent);
    if (at.lte(0) || at.gt(100) || pay.lte(0) || pay.gt(100)) return "Each step needs percentages between 1 and 100";
    if (at.lte(lastAt)) return "Steps must go up: 30%, then 60%, then 100% …";
    if (pay.lt(lastPay)) return "The agent's share can't go down at a later step";
    lastAt = at;
    lastPay = pay;
  }
  if (!lastAt.equals(100) || !lastPay.equals(100)) return "The last step must be: client paid 100% → agent gets 100%";
  return null;
}

/** How far the client has paid, 0–100 (2 decimals), excluding GST. */
export function clientPaidPercent(receivedExGst: MoneyInput, clientPrice: MoneyInput) {
  const v = D(clientPrice);
  if (v.lte(0)) return D(0);
  return Decimal.min(D(100), round2(D(receivedExGst).dividedBy(v).times(100)));
}

/** Commission the agent has earned so far (before what's already been paid / requested). */
export function commissionDue(input: {
  commission: MoneyInput;
  clientPrice: MoneyInput;
  receivedExGst: MoneyInput;
  rule: PayoutRule;
  steps?: PayoutStep[] | null;
}) {
  const c = D(input.commission);
  const price = D(input.clientPrice);
  const got = D(input.receivedExGst);
  const paidRatio = price.lte(0) ? D(0) : Decimal.min(D(1), got.dividedBy(price));
  const fullyPaid = price.gt(0) && price.minus(got).lte(1); // ₹1 rounding tolerance
  switch (input.rule) {
    case "ON_FULL_PAYMENT":
      return fullyPaid ? c : D(0);
    case "STEPS": {
      const pct = paidRatio.times(100);
      let share = D(0);
      for (const s of input.steps ?? []) if (pct.gte(D(s.atPercent)) || (fullyPaid && D(s.atPercent).equals(100))) share = D(s.payPercent);
      return round2(c.times(share).dividedBy(100));
    }
    default:
      return fullyPaid ? c : round2(c.times(paidRatio));
  }
}
