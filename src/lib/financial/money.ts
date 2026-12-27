/**
 * Money helpers. Every calculation in Finance OS goes through these.
 *
 * Rules:
 *  - Never use JavaScript `number` arithmetic on money. 0.1 + 0.2 !== 0.3.
 *  - Amounts are rounded to 2 decimals (paise) with ROUND_HALF_UP, the way
 *    Indian invoices and GST are rounded.
 */
import Decimal from "decimal.js";

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export { Decimal };
export type MoneyInput = Decimal.Value | { toString(): string };

/** Build a Decimal from a number, string, Decimal or Prisma.Decimal. */
export function D(value: MoneyInput | null | undefined): Decimal {
  if (value === null || value === undefined) return new Decimal(0);
  if (value instanceof Decimal) return value;
  if (typeof value === "number" || typeof value === "string") return new Decimal(value);
  return new Decimal(value.toString());
}

/** Round to paise. */
export function round2(value: MoneyInput): Decimal {
  return D(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

export function sum(values: MoneyInput[]): Decimal {
  return values.reduce<Decimal>((acc, v) => acc.plus(D(v)), new Decimal(0));
}

export function isZero(value: MoneyInput): boolean {
  return D(value).isZero();
}

/** Convert a foreign-currency amount into base currency (INR). */
export function toBase(amount: MoneyInput, exchangeRate: MoneyInput): Decimal {
  return round2(D(amount).times(D(exchangeRate)));
}

/**
 * Format for display in Indian numbering: ₹7,00,000.00
 */
export function formatMoney(value: MoneyInput, currency = "INR"): string {
  const n = round2(value).toNumber(); // display only, never for maths
  return new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
  }).format(n);
}
