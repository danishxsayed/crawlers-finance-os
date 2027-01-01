import { describe, expect, it } from "vitest";
import { milestoneBilling, type MilestoneInvoiceLine } from "@/lib/financial/milestone-billing";

// Design approval: ₹1,37,500 (25% of ₹5,50,000), GST 18%
const inv = (id: string, taxable: number, paid: number, status = "ISSUED", extra: Partial<MilestoneInvoiceLine["invoice"]> = {}): MilestoneInvoiceLine => ({
  taxableAmount: taxable,
  invoice: { id, invoiceNumber: `INV/${id}`, status, documentType: "TAX_INVOICE", totalAmount: taxable * 1.18, amountPaid: paid, amountCredited: 0, ...extra },
});
const n = (x: { toNumber(): number }) => x.toNumber();

describe("milestone billing", () => {
  it("nothing billed", () => {
    const b = milestoneBilling(137500, []);
    expect([b.state, n(b.toBill), n(b.billed)]).toEqual(["NOT_BILLED", 137500, 0]);
  });

  it("the screenshot case: ₹55,000 billed and paid on a ₹1,37,500 milestone is NOT 'Paid'", () => {
    const b = milestoneBilling(137500, [inv("4", 55000, 64900, "PAID")]);
    expect(b.state).toBe("PART_PAID");
    expect([n(b.billed), n(b.paid), n(b.toBill), n(b.dueOnInvoices)]).toEqual([55000, 55000, 82500, 0]);
    expect(b.fullyPaid).toBe(false);
  });

  it("client pays only ₹10,000 of an invoice for the whole milestone", () => {
    const b = milestoneBilling(137500, [inv("5", 137500, 11800, "PARTIALLY_PAID")]); // ₹11,800 incl. GST = ₹10,000 before GST
    expect(b.state).toBe("PART_PAID");
    expect([n(b.billed), n(b.paid), n(b.toBill), n(b.dueOnInvoices)]).toEqual([137500, 10000, 0, 127500]);
  });

  it("billed over two invoices and both paid → Paid", () => {
    const b = milestoneBilling(137500, [inv("4", 55000, 64900, "PAID"), inv("7", 82500, 97350, "PAID")]);
    expect([b.state, n(b.paid), n(b.toBill)]).toEqual(["PAID", 137500, 0]);
  });

  it("part billed, nothing paid; drafts hold the amount but aren't 'issued'", () => {
    expect(milestoneBilling(137500, [inv("4", 55000, 0)]).state).toBe("PART_BILLED");
    const d = milestoneBilling(137500, [inv("8", 137500, 0, "DRAFT")]);
    expect([d.state, n(d.toBill), n(d.paid)]).toEqual(["NOT_ISSUED", 0, 0]);
  });

  it("cancelled invoices and proformas don't count; credit notes reduce what was billed", () => {
    const b = milestoneBilling(137500, [
      inv("c", 137500, 0, "CANCELLED"),
      inv("p", 137500, 0, "ISSUED", { documentType: "PROFORMA_INVOICE" }),
      inv("9", 100000, 0, "ISSUED", { amountCredited: 11800 }), // ₹10,000 before GST credited back
    ]);
    expect([b.state, n(b.billed), n(b.toBill)]).toEqual(["PART_BILLED", 90000, 47500]);
  });

  it("overdue wins over part paid so it's noticed", () => {
    expect(milestoneBilling(137500, [inv("4", 137500, 11800, "OVERDUE")]).state).toBe("OVERDUE");
  });
});
