/**
 * Document numbering (PRD §7.5): CT/INV/2026-27/0001
 * Indian financial year runs April 1 – March 31 (configurable start month).
 */

/** "2026-27" for any date between 1 Apr 2026 and 31 Mar 2027 (start month 4). */
export function financialYearLabel(date: Date, startMonth = 4): string {
  const month = date.getUTCMonth() + 1;
  const startYear = month >= startMonth ? date.getUTCFullYear() : date.getUTCFullYear() - 1;
  if (startMonth === 1) return String(startYear);
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`;
}

export function formatDocumentNumber(prefix: string, financialYear: string, n: number, pad = 4): string {
  if (!Number.isInteger(n) || n < 1) throw new Error("Sequence number must be a positive integer");
  return `${prefix}/${financialYear}/${String(n).padStart(pad, "0")}`;
}

export const DEFAULT_PREFIXES = {
  TAX_INVOICE: "CT/INV",
  FINAL_INVOICE: "CT/INV",
  ADVANCE_INVOICE: "CT/ADV",
  PROFORMA_INVOICE: "CT/PI",
  CREDIT_NOTE: "CT/CN",
  DEBIT_NOTE: "CT/DN",
  RECEIPT: "CT/RCPT",
  EXPENSE: "CT/EXP",
} as const;
