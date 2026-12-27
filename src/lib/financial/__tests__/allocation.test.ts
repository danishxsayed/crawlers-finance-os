import { describe, expect, it } from "vitest";
import { agingBucket, daysOverdue, grossPayment, invoiceSettlement, suggestAllocations, validateAllocations } from "../allocation";

const day = (s: string) => new Date(s + "T00:00:00Z");
const invoices = [
  { id: "A", invoiceNumber: "CT/INV/2026-27/0001", invoiceDate: day("2026-10-01"), balanceDue: 60000 },
  { id: "B", invoiceNumber: "CT/INV/2026-27/0002", invoiceDate: day("2026-10-15"), balanceDue: 40000 },
];

describe("TDS", () => {
  it("gross = received + TDS", () => {
    expect(grossPayment(98000, 2000).toNumber()).toBe(100000);
  });
  it("rejects empty payments", () => {
    expect(() => grossPayment(0, 0)).toThrow();
  });
});

describe("allocation (PRD §8.2)", () => {
  it("splits ₹1,00,000 across invoice A and B", () => {
    const r = validateAllocations({ paymentAvailable: 100000, invoices, requests: [{ invoiceId: "A", amount: 60000 }, { invoiceId: "B", amount: 40000 }] });
    expect(r.unallocated.toNumber()).toBe(0);
  });
  it("keeps the remainder as customer credit", () => {
    const r = validateAllocations({ paymentAvailable: 120000, invoices, requests: [{ invoiceId: "A", amount: 60000 }] });
    expect(r.unallocated.toNumber()).toBe(60000);
  });
  it("cannot exceed the payment", () => {
    expect(() => validateAllocations({ paymentAvailable: 50000, invoices, requests: [{ invoiceId: "A", amount: 60000 }] })).toThrow(/available/);
  });
  it("cannot exceed the invoice balance", () => {
    expect(() => validateAllocations({ paymentAvailable: 100000, invoices, requests: [{ invoiceId: "B", amount: 50000 }] })).toThrow(/balance/);
  });
  it("rejects duplicates and unknown invoices", () => {
    expect(() => validateAllocations({ paymentAvailable: 100000, invoices, requests: [{ invoiceId: "A", amount: 1 }, { invoiceId: "A", amount: 1 }] })).toThrow();
    expect(() => validateAllocations({ paymentAvailable: 100000, invoices, requests: [{ invoiceId: "Z", amount: 1 }] })).toThrow();
  });
  it("suggests oldest first", () => {
    const s = suggestAllocations(70000, [...invoices].reverse());
    expect(s.map((x) => [x.invoiceId, Number(x.amount.toString())])).toEqual([["A", 60000], ["B", 10000]]);
  });
});

describe("partial payments (PRD §8.3)", () => {
  it("₹5L invoice, ₹2L + ₹1.5L paid -> ₹1.5L left, Partially Paid", () => {
    const r = invoiceSettlement({ totalAmount: 500000, amountPaid: 350000, amountCredited: 0, dueDate: day("2026-12-31"), today: day("2026-11-26") });
    expect(r.balanceDue.toNumber()).toBe(150000);
    expect(r.status).toBe("PARTIALLY_PAID");
  });
  it("paid in full", () => {
    expect(invoiceSettlement({ totalAmount: 500000, amountPaid: 450000, amountCredited: 50000, today: day("2026-11-26") }).status).toBe("PAID");
  });
  it("overdue", () => {
    expect(invoiceSettlement({ totalAmount: 1000, amountPaid: 0, amountCredited: 0, dueDate: day("2026-11-01"), today: day("2026-11-26") }).status).toBe("OVERDUE");
  });
  it("never over-settles", () => {
    expect(() => invoiceSettlement({ totalAmount: 1000, amountPaid: 1001, amountCredited: 0, today: day("2026-11-26") })).toThrow();
  });
});

describe("aging (PRD §11.3)", () => {
  const today = day("2026-11-26");
  it("buckets", () => {
    expect(agingBucket(day("2026-12-01"), today)).toBe("CURRENT");
    expect(agingBucket(day("2026-11-25"), today)).toBe("1_30");
    expect(agingBucket(day("2026-10-20"), today)).toBe("31_60");
    expect(agingBucket(day("2026-09-10"), today)).toBe("61_90");
    expect(agingBucket(day("2026-01-01"), today)).toBe("90_PLUS");
    expect(daysOverdue(day("2026-11-16"), today)).toBe(10);
  });
});
