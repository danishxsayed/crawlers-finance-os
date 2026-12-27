/**
 * GST calculation for invoices (PRD §7.3, v1.1 fix).
 *
 *  - Client in the same state as Crawlers (Karnataka, 29)  -> CGST + SGST (half each)
 *  - Client in a different Indian state                    -> IGST
 *  - Export under LUT / SEZ                                 -> zero-rated (no GST)
 *  - Proforma invoices carry no tax (they are not tax invoices)
 */
import { D, Decimal, round2, sum, type MoneyInput } from "./money";

export type TaxType = "INTRA_STATE" | "INTER_STATE" | "ZERO_RATED" | "NONE";
export type GstTreatment = "REGISTERED" | "UNREGISTERED" | "EXPORT_LUT" | "SEZ";
export type DocumentType =
  | "TAX_INVOICE"
  | "PROFORMA_INVOICE"
  | "ADVANCE_INVOICE"
  | "FINAL_INVOICE"
  | "CREDIT_NOTE"
  | "DEBIT_NOTE";

export function determineTaxType(input: {
  documentType: DocumentType;
  companyGstRegistered: boolean;
  companyStateCode: string;
  clientGstTreatment: GstTreatment;
  clientStateCode?: string | null;
  clientCountry: string;
}): TaxType {
  if (input.documentType === "PROFORMA_INVOICE") return "NONE";
  if (!input.companyGstRegistered) return "NONE";
  if (input.clientGstTreatment === "EXPORT_LUT" || input.clientGstTreatment === "SEZ") return "ZERO_RATED";
  if (input.clientCountry !== "IN") return "ZERO_RATED";
  if (!input.clientStateCode) {
    throw new Error("Client state is required to decide CGST/SGST vs IGST");
  }
  return input.clientStateCode === input.companyStateCode ? "INTRA_STATE" : "INTER_STATE";
}

export interface LineInput {
  quantity: MoneyInput;
  unitPrice: MoneyInput;
  discountAmount?: MoneyInput;
  gstRate: MoneyInput; // e.g. 18
}

export interface LineResult {
  gross: Decimal;
  discountAmount: Decimal;
  taxableAmount: Decimal;
  gstRate: Decimal;
  cgstAmount: Decimal;
  sgstAmount: Decimal;
  igstAmount: Decimal;
  taxAmount: Decimal;
  totalAmount: Decimal;
}

export function calculateLine(line: LineInput, taxType: TaxType): LineResult {
  const quantity = D(line.quantity);
  const unitPrice = D(line.unitPrice);
  const discountAmount = round2(line.discountAmount ?? 0);
  if (quantity.lte(0)) throw new Error("Quantity must be greater than zero");
  if (unitPrice.lt(0)) throw new Error("Unit price cannot be negative");

  const gross = round2(quantity.times(unitPrice));
  if (discountAmount.lt(0) || discountAmount.gt(gross)) {
    throw new Error("Discount must be between zero and the line amount");
  }
  const taxableAmount = gross.minus(discountAmount);
  const rate = taxType === "ZERO_RATED" || taxType === "NONE" ? new Decimal(0) : D(line.gstRate);

  let cgstAmount = new Decimal(0);
  let sgstAmount = new Decimal(0);
  let igstAmount = new Decimal(0);

  if (taxType === "INTRA_STATE") {
    const half = rate.dividedBy(2);
    cgstAmount = round2(taxableAmount.times(half).dividedBy(100));
    sgstAmount = round2(taxableAmount.times(half).dividedBy(100));
  } else if (taxType === "INTER_STATE") {
    igstAmount = round2(taxableAmount.times(rate).dividedBy(100));
  }

  const taxAmount = cgstAmount.plus(sgstAmount).plus(igstAmount);
  return {
    gross,
    discountAmount,
    taxableAmount,
    gstRate: rate,
    cgstAmount,
    sgstAmount,
    igstAmount,
    taxAmount,
    totalAmount: taxableAmount.plus(taxAmount),
  };
}

export function calculateInvoice(lines: LineInput[], taxType: TaxType) {
  if (lines.length === 0) throw new Error("An invoice needs at least one line item");
  const results = lines.map((l) => calculateLine(l, taxType));
  return {
    lines: results,
    subtotal: sum(results.map((r) => r.gross)),
    discountAmount: sum(results.map((r) => r.discountAmount)),
    taxableAmount: sum(results.map((r) => r.taxableAmount)),
    cgstAmount: sum(results.map((r) => r.cgstAmount)),
    sgstAmount: sum(results.map((r) => r.sgstAmount)),
    igstAmount: sum(results.map((r) => r.igstAmount)),
    taxAmount: sum(results.map((r) => r.taxAmount)),
    totalAmount: sum(results.map((r) => r.totalAmount)),
  };
}
