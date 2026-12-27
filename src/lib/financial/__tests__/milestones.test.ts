import { describe, expect, it } from "vitest";
import { percentOf, resolveMilestoneAmounts } from "../milestones";

describe("milestone amounts: fixed ₹ or % of contract", () => {
  it("30/20/30/20 of ₹7,00,000", () => {
    const r = resolveMilestoneAmounts(700000, [30, 20, 30, 20].map((p) => ({ unit: "PERCENT" as const, percentage: p })));
    expect(r.map((x) => x.toNumber())).toEqual([210000, 140000, 210000, 140000]);
  });
  it("rounding paise go to the last % row so 100% adds up exactly", () => {
    const r = resolveMilestoneAmounts(100000, [33.33, 33.33, 33.34].map((p) => ({ unit: "PERCENT" as const, percentage: p })));
    expect(r.reduce((a, x) => a + x.toNumber(), 0)).toBe(100000);
    const odd = resolveMilestoneAmounts("99999.99", [{ unit: "PERCENT", percentage: 50 }, { unit: "PERCENT", percentage: 50 }]);
    expect(odd.map((x) => x.toFixed(2))).toEqual(["50000.00", "49999.99"]);
  });
  it("mixes fixed and %", () => {
    const r = resolveMilestoneAmounts(700000, [
      { unit: "AMOUNT", amount: 200000 },
      { unit: "PERCENT", percentage: 50 },
      { unit: "AMOUNT", amount: 150000 },
    ]);
    expect(r.map((x) => x.toNumber())).toEqual([200000, 350000, 150000]);
  });
  it("does not hide a real gap", () => {
    const r = resolveMilestoneAmounts(700000, [{ unit: "PERCENT", percentage: 50 }, { unit: "PERCENT", percentage: 40 }]);
    expect(r.reduce((a, x) => a + x.toNumber(), 0)).toBe(630000);
  });
  it("rejects silly percentages", () => {
    expect(() => resolveMilestoneAmounts(1000, [{ unit: "PERCENT", percentage: 0 }])).toThrow();
    expect(() => resolveMilestoneAmounts(1000, [{ unit: "PERCENT", percentage: 120 }])).toThrow();
  });
  it("shows % of contract", () => {
    expect(percentOf(210000, 700000)?.toNumber()).toBe(30);
    expect(percentOf(1, 0)).toBeNull();
  });
});
