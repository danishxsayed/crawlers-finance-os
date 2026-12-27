/** Small shared helpers that every screen relies on. */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { formValues, toActionState } from "@/lib/actions/result";
import { BusinessError } from "@/lib/errors";
import { parse, ValidationError } from "@/lib/validation/common";
import { cn } from "@/lib/utils/cn";
import { DEFAULT_PREFIXES, financialYearLabel, formatDocumentNumber } from "@/lib/financial/numbering";
import { D, formatMoney, isZero, round2, sum, toBase } from "@/lib/financial/money";
import { amountInWords, integerToIndianWords } from "@/lib/india/words";
import { formatIndian, unformatIndian } from "@/lib/utils/indian-number";
import { calculateLine, determineTaxType } from "@/lib/financial/gst";
import { assertCanMarkComplete, validateMilestonePlan } from "@/lib/financial/revenue";

describe("form results", () => {
  it("turns validation errors into field messages and keeps typed values", () => {
    const r = toActionState(new ValidationError({ amount: "Too big" }), { amount: "99" });
    expect(r).toEqual({ error: "Please fix the highlighted fields.", fields: { amount: "Too big" }, values: { amount: "99" } });
    expect(toActionState(new ValidationError({ _: "Client not found" }))?.error).toBe("Client not found");
  });
  it("shows business-rule messages as they are", () => {
    expect(toActionState(new BusinessError("Month is closed"))?.error).toBe("Month is closed");
  });
  it("re-throws unexpected errors (they become a 500 and are logged)", () => {
    expect(() => toActionState(new Error("db down"))).toThrow("db down");
  });
  it("reads form values and skips files and React's internal fields", () => {
    const f = new FormData();
    f.set("name", "Acme");
    f.set("$ACTION_ID", "x");
    f.set("file", new Blob(["x"]), "a.txt");
    expect(formValues(f)).toEqual({ name: "Acme" });
  });
  it("zod parse errors become ValidationError with field paths", () => {
    try {
      parse(z.object({ a: z.string().min(2, "short") }), { a: "x" });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ValidationError);
      expect((e as ValidationError).fields.a).toBe("short");
    }
  });
});

describe("numbers and words", () => {
  it("financial year and document numbers", () => {
    expect(financialYearLabel(new Date("2026-03-31T12:00:00Z"))).toBe("2025-26");
    expect(financialYearLabel(new Date("2026-04-01T12:00:00Z"))).toBe("2026-27");
    expect(formatDocumentNumber(DEFAULT_PREFIXES.TAX_INVOICE, "2026-27", 7)).toBe("CT/INV/2026-27/0007");
    expect(formatDocumentNumber("CT/RCPT", "2026-27", 12345)).toBe("CT/RCPT/2026-27/12345");
  });
  it("money helpers never use floats", () => {
    expect(sum(["0.1", "0.2"]).toString()).toBe("0.3");
    expect(round2("2.005").toString()).toBe("2.01");
    expect(isZero("0.00")).toBe(true);
    expect(toBase("100", "83.25").toString()).toBe("8325");
    expect(D(null).toString()).toBe("0");
    expect(formatMoney("1234567.5")).toBe("₹12,34,567.50");
    expect(formatMoney("-500")).toMatch(/-₹500\.00|₹-500\.00/);
  });
  it("amount in words, Indian system", () => {
    expect(integerToIndianWords(0)).toBe("Zero");
    expect(integerToIndianWords(125000)).toBe("One Lakh Twenty-Five Thousand");
    expect(integerToIndianWords(123456789)).toBe("Twelve Crore Thirty-Four Lakh Fifty-Six Thousand Seven Hundred Eighty-Nine");
    expect(amountInWords("50000")).toBe("Rupees Fifty Thousand Only");
    expect(amountInWords("1250.50")).toBe("Rupees One Thousand Two Hundred Fifty and Fifty Paise Only");
    expect(amountInWords("10", "USD")).toBe("USD Ten Only");
  });
  it("comma formatting while typing", () => {
    expect(formatIndian("2000000")).toBe("20,00,000");
    expect(unformatIndian("20,00,000")).toBe("2000000");
    expect(formatIndian("")).toBe("");
  });
  it("class names helper merges Tailwind classes", () => {
    expect(cn("px-2", false && "hidden", "px-4")).toBe("px-4");
  });
});

describe("GST and milestones edge cases", () => {
  it("export and SEZ are zero-rated; unregistered company charges no GST", () => {
    expect(determineTaxType({ documentType: "TAX_INVOICE", companyStateCode: "29", companyGstRegistered: true, clientStateCode: null, clientCountry: "US", clientGstTreatment: "EXPORT_LUT" })).toBe("ZERO_RATED");
    expect(determineTaxType({ documentType: "TAX_INVOICE", companyStateCode: "29", companyGstRegistered: true, clientStateCode: "27", clientCountry: "IN", clientGstTreatment: "SEZ" })).toBe("ZERO_RATED");
    expect(() => determineTaxType({ documentType: "TAX_INVOICE", companyStateCode: "29", companyGstRegistered: true, clientStateCode: null, clientCountry: "IN", clientGstTreatment: "UNREGISTERED" })).toThrow(/state/);
    expect(determineTaxType({ documentType: "TAX_INVOICE", companyStateCode: "29", companyGstRegistered: false, clientStateCode: "29", clientCountry: "IN", clientGstTreatment: "UNREGISTERED" })).toBe("NONE");
    expect(determineTaxType({ documentType: "PROFORMA_INVOICE", companyStateCode: "29", companyGstRegistered: true, clientStateCode: "29", clientCountry: "IN", clientGstTreatment: "UNREGISTERED" })).toBe("NONE");
  });
  it("a discount bigger than the line is refused", () => {
    expect(() => calculateLine({ quantity: "1", unitPrice: "100", discountAmount: "150", gstRate: "18" }, "INTRA_STATE")).toThrow();
  });
  it("milestone plan problems are listed in plain words", () => {
    const r = validateMilestonePlan([
      { id: "a", amount: "600", isFinal: false, isBillingOnly: false, status: "PENDING" },
      { id: "b", amount: "300", isFinal: false, isBillingOnly: false, status: "PENDING" },
    ] as never, "1000");
    expect(r.ok).toBe(false);
    expect(r.problems.join(" ")).toMatch(/add up to 900\.00.*1000\.00/);
    expect(r.problems.join(" ")).toMatch(/one milestone must be marked as final/);
    expect(() => assertCanMarkComplete({ id: "x", amount: "1", isFinal: false, isBillingOnly: true, status: "PENDING" } as never)).toThrow(/advance/);
  });
});
