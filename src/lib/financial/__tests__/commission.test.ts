import { describe, expect, it } from "vitest";
import { clientPaidPercent, clientPriceFor, commissionDue, splitClientPrice, validateSteps } from "../commission";

const n = (x: { toString(): string }) => Number(x.toString());

describe("agent commission", () => {
  it("your example: ₹10,000 + 30% = ₹13,000, commission ₹3,000", () => {
    expect(n(clientPriceFor("10000", "PERCENT", "30"))).toBe(13000);
    const s = splitClientPrice("13000", "PERCENT", "30");
    expect([n(s.ourPrice), n(s.commission)]).toEqual([10000, 3000]);
    expect(n(splitClientPrice("13000", "AMOUNT", "3000").ourPrice)).toBe(10000);
  });

  it("proportional: client pays 30% → agent due 30%; then 60% → 60%", () => {
    const base = { commission: "3000", clientPrice: "13000", rule: "PROPORTIONAL" as const };
    expect(n(commissionDue({ ...base, receivedExGst: "3900" }))).toBe(900);
    expect(n(commissionDue({ ...base, receivedExGst: "7800" }))).toBe(1800);
    expect(n(commissionDue({ ...base, receivedExGst: "12999.50" }))).toBe(3000); // within ₹1 = fully paid
    expect(n(commissionDue({ ...base, receivedExGst: "20000" }))).toBe(3000); // never more than the commission
  });

  it("custom steps and full-payment-only", () => {
    const steps = [{ atPercent: "30", payPercent: "50" }, { atPercent: "100", payPercent: "100" }];
    const base = { commission: "3000", clientPrice: "13000", rule: "STEPS" as const, steps };
    expect(n(commissionDue({ ...base, receivedExGst: "3000" }))).toBe(0); // 23% paid
    expect(n(commissionDue({ ...base, receivedExGst: "3900" }))).toBe(1500);
    expect(n(commissionDue({ ...base, receivedExGst: "13000" }))).toBe(3000);
    expect(n(commissionDue({ commission: "3000", clientPrice: "13000", rule: "ON_FULL_PAYMENT", receivedExGst: "12000" }))).toBe(0);
    expect(validateSteps(steps)).toBeNull();
    expect(validateSteps([{ atPercent: "50", payPercent: "50" }])).toMatch(/last step/);
    expect(validateSteps([{ atPercent: "60", payPercent: "60" }, { atPercent: "30", payPercent: "70" }, { atPercent: "100", payPercent: "100" }])).toMatch(/go up/);
  });

  it("paid percent", () => {
    expect(n(clientPaidPercent("3900", "13000"))).toBe(30);
  });
});
