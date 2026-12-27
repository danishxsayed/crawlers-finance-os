import { describe, expect, it } from "vitest";
import { D, round2, sum, toBase } from "../money";
import { calculateInvoice, calculateLine, determineTaxType } from "../gst";

describe("money", () => {
  it("never suffers float errors", () => {
    expect(sum([0.1, 0.2]).equals(D("0.3"))).toBe(true);
  });
  it("rounds half up to paise", () => {
    expect(round2("10.005").toFixed(2)).toBe("10.01");
    expect(round2("10.004").toFixed(2)).toBe("10.00");
  });
  it("converts to INR", () => {
    expect(toBase(1000, "83.4567").toFixed(2)).toBe("83456.70");
  });
});

describe("GST tax type", () => {
  const base = { documentType: "TAX_INVOICE" as const, companyGstRegistered: true, companyStateCode: "29", clientCountry: "IN" };
  it("Karnataka client -> CGST+SGST", () => {
    expect(determineTaxType({ ...base, clientGstTreatment: "REGISTERED", clientStateCode: "29" })).toBe("INTRA_STATE");
  });
  it("Maharashtra client -> IGST", () => {
    expect(determineTaxType({ ...base, clientGstTreatment: "REGISTERED", clientStateCode: "27" })).toBe("INTER_STATE");
  });
  it("US client -> zero rated", () => {
    expect(determineTaxType({ ...base, clientGstTreatment: "EXPORT_LUT", clientCountry: "US" })).toBe("ZERO_RATED");
  });
  it("proforma -> no tax", () => {
    expect(determineTaxType({ ...base, documentType: "PROFORMA_INVOICE", clientGstTreatment: "REGISTERED", clientStateCode: "29" })).toBe("NONE");
  });
  it("Indian client without state is an error", () => {
    expect(() => determineTaxType({ ...base, clientGstTreatment: "REGISTERED" })).toThrow();
  });
});

describe("invoice calculation", () => {
  it("splits 18% into 9% CGST + 9% SGST", () => {
    const r = calculateLine({ quantity: 1, unitPrice: 150000, gstRate: 18 }, "INTRA_STATE");
    expect(r.cgstAmount.toFixed(2)).toBe("13500.00");
    expect(r.sgstAmount.toFixed(2)).toBe("13500.00");
    expect(r.totalAmount.toFixed(2)).toBe("177000.00");
  });
  it("applies discount before tax, IGST", () => {
    const r = calculateLine({ quantity: 2, unitPrice: 50000, discountAmount: 10000, gstRate: 18 }, "INTER_STATE");
    expect(r.taxableAmount.toFixed(2)).toBe("90000.00");
    expect(r.igstAmount.toFixed(2)).toBe("16200.00");
    expect(r.totalAmount.toFixed(2)).toBe("106200.00");
  });
  it("zero-rated export has no tax", () => {
    const r = calculateLine({ quantity: 1, unitPrice: 5000, gstRate: 18 }, "ZERO_RATED");
    expect(r.taxAmount.toFixed(2)).toBe("0.00");
  });
  it("totals multiple lines", () => {
    const inv = calculateInvoice(
      [
        { quantity: 1, unitPrice: 100000, gstRate: 18 },
        { quantity: 3, unitPrice: "333.33", gstRate: 18 },
      ],
      "INTRA_STATE",
    );
    expect(inv.taxableAmount.toFixed(2)).toBe("100999.99");
    expect(inv.totalAmount.equals(inv.taxableAmount.plus(inv.taxAmount))).toBe(true);
  });
  it("rejects bad lines", () => {
    expect(() => calculateLine({ quantity: 0, unitPrice: 1, gstRate: 18 }, "NONE")).toThrow();
    expect(() => calculateLine({ quantity: 1, unitPrice: 100, discountAmount: 200, gstRate: 18 }, "NONE")).toThrow();
    expect(() => calculateInvoice([], "NONE")).toThrow();
  });
});
