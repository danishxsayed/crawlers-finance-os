/**
 * Amount in words, Indian system: 1,25,000.50 -> "Rupees One Lakh Twenty-Five Thousand and Fifty Paise Only"
 */
import { D, type MoneyInput } from "@/lib/financial/money";

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen",
  "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function twoDigits(n: number): string {
  if (n < 20) return ONES[n];
  return TENS[Math.floor(n / 10)] + (n % 10 ? "-" + ONES[n % 10] : "");
}
function threeDigits(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  return [h ? ONES[h] + " Hundred" : "", r ? twoDigits(r) : ""].filter(Boolean).join(" ");
}

export function integerToIndianWords(n: number): string {
  if (n === 0) return "Zero";
  const parts: string[] = [];
  const crore = Math.floor(n / 1e7);
  const lakh = Math.floor((n % 1e7) / 1e5);
  const thousand = Math.floor((n % 1e5) / 1e3);
  const rest = n % 1e3;
  if (crore) parts.push((crore > 999 ? integerToIndianWords(crore) : threeDigits(crore)) + " Crore");
  if (lakh) parts.push(twoDigits(lakh) + " Lakh");
  if (thousand) parts.push(twoDigits(thousand) + " Thousand");
  if (rest) parts.push(threeDigits(rest));
  return parts.join(" ");
}

export function amountInWords(amount: MoneyInput, currency = "INR"): string {
  const v = D(amount).abs().toDecimalPlaces(2);
  const whole = v.floor().toNumber();
  const fraction = v.minus(v.floor()).times(100).round().toNumber();
  const unit = currency === "INR" ? ["Rupees", "Paise"] : [currency, "Cents"];
  return `${unit[0]} ${integerToIndianWords(whole)}${fraction ? ` and ${twoDigits(fraction)} ${unit[1]}` : ""} Only`;
}
