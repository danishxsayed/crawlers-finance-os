import { describe, expect, it } from "vitest";
import {
  projectMoneySummary,
  revenueOnCancellation,
  revenueOnConfirmation,
  revisedContractValue,
  serviceMonthsToRecognise,
  validateMilestonePlan,
  type MilestoneLike,
} from "../revenue";
import { sum } from "../money";

const plan = (): MilestoneLike[] => [
  { id: "adv", milestoneName: "Advance", amount: 200000, isBillingOnly: true, isFinal: false, status: "PENDING" },
  { id: "des", milestoneName: "Design", amount: 150000, isBillingOnly: false, isFinal: false, status: "PENDING" },
  { id: "dev", milestoneName: "Development", amount: 200000, isBillingOnly: false, isFinal: false, status: "PENDING" },
  { id: "fin", milestoneName: "Final delivery", amount: 150000, isBillingOnly: false, isFinal: true, status: "PENDING" },
];
const day = (s: string) => new Date(s + "T00:00:00Z");

describe("contract value", () => {
  it("only approved variations count", () => {
    const v = revisedContractValue(700000, [
      { amount: 50000, status: "APPROVED" },
      { amount: 90000, status: "DRAFT" },
      { amount: 20000, status: "REJECTED" },
      { amount: -10000, status: "APPROVED" },
    ]);
    expect(v.toFixed(2)).toBe("740000.00");
  });
});

describe("milestone plan", () => {
  it("accepts the PRD example", () => {
    expect(validateMilestonePlan(plan(), 700000).ok).toBe(true);
  });
  it("flags a plan that does not add up", () => {
    const r = validateMilestonePlan(plan(), 750000);
    expect(r.ok).toBe(false);
    expect(r.problems[0]).toMatch(/add up/);
  });
});

describe("worked example from HOW_WE_COUNT_MONEY.md (₹7L app)", () => {
  it("walks the five numbers through the project", () => {
    const m = plan();
    const earned: number[] = [];
    const confirm = (id: string, on: string) => {
      m.find((x) => x.id === id)!.status = "COMPLETED";
      const entries = revenueOnConfirmation(m, id, day(on));
      m.find((x) => x.id === id)!.status = "CONFIRMED";
      for (const e of entries) {
        earned.push(e.amount.toNumber());
        const target = m.find((x) => x.id === e.milestoneId);
        if (target) target.status = "CONFIRMED";
      }
      return entries;
    };
    const summary = (received: number, invoiced: number) =>
      projectMoneySummary({ originalContractValue: 700000, variations: [], earned: sum(earned), invoiced, received, costs: 0 });

    // 1. Signed, advance paid
    let s = summary(200000, 200000);
    expect([s.earned, s.received, s.clientOwes, s.advanceHeld].map((x) => x.toNumber())).toEqual([0, 200000, 0, 200000]);

    // 2. Design approved, invoiced, unpaid
    confirm("des", "2026-12-10");
    s = summary(200000, 350000);
    expect([s.earned, s.received, s.clientOwes, s.advanceHeld].map((x) => x.toNumber())).toEqual([150000, 200000, 150000, 200000]);

    // 3. Design paid
    s = summary(350000, 350000);
    expect([s.earned, s.clientOwes, s.advanceHeld].map((x) => x.toNumber())).toEqual([150000, 0, 200000]);

    // 4. Development done and paid
    confirm("dev", "2027-01-20");
    s = summary(550000, 550000);
    expect([s.earned, s.advanceHeld].map((x) => x.toNumber())).toEqual([350000, 200000]);

    // 5. Final delivery: final milestone + advance released together
    const entries = confirm("fin", "2027-02-28");
    expect(entries.map((e) => e.source)).toEqual(["MILESTONE", "ADVANCE_RELEASE"]);
    s = summary(700000, 700000);
    expect([s.earned, s.received, s.clientOwes, s.advanceHeld, s.yetToEarn].map((x) => x.toNumber())).toEqual([
      700000, 700000, 0, 0, 0,
    ]);
  });

  it("refuses to confirm work the PM has not marked complete", () => {
    expect(() => revenueOnConfirmation(plan(), "des", day("2026-12-01"))).toThrow(/COMPLETED/);
  });
  it("refuses to confirm the advance directly", () => {
    expect(() => revenueOnConfirmation(plan(), "adv", day("2026-12-01"))).toThrow(/advance/i);
  });
  it("refuses final delivery while other work is open", () => {
    const m = plan();
    m[3].status = "COMPLETED";
    expect(() => revenueOnConfirmation(m, "fin", day("2026-12-01"))).toThrow(/Design, Development/);
  });
});

describe("monthly services", () => {
  it("earns only fully served months, once each", () => {
    const entries = serviceMonthsToRecognise({
      startDate: day("2026-09-15"),
      monthlyFee: 40000,
      alreadyRecognised: [day("2026-09-01")],
      asOf: day("2026-11-30"),
    });
    expect(entries.map((e) => e.serviceMonth!.toISOString().slice(0, 7))).toEqual(["2026-10", "2026-11"]);
    expect(entries[1].earnedOn.toISOString().slice(0, 10)).toBe("2026-11-30");
  });
  it("stops at the contract end", () => {
    const entries = serviceMonthsToRecognise({
      startDate: day("2026-01-01"),
      endDate: day("2026-03-31"),
      monthlyFee: 10000,
      alreadyRecognised: [],
      asOf: day("2026-12-31"),
    });
    expect(entries).toHaveLength(3);
  });
});

describe("cancellation", () => {
  it("keeps or refunds the unearned advance", () => {
    expect(revenueOnCancellation({ advanceHeld: 200000, decision: "KEEP", cancelledOn: day("2027-01-01") })[0].amount.toNumber()).toBe(200000);
    expect(revenueOnCancellation({ advanceHeld: 200000, decision: "REFUND", cancelledOn: day("2027-01-01") })).toEqual([]);
  });
});

describe("advance held", () => {
  it("an advance invoice that is not paid yet is not cash in hand", () => {
    const s = projectMoneySummary({ originalContractValue: 700000, variations: [], earned: 0, invoiced: 200000, received: 0, costs: 0 });
    expect(s.billedAheadOfWork.toNumber()).toBe(200000);
    expect(s.advanceHeld.toNumber()).toBe(0);
  });
});

describe("profit", () => {
  it("uses earned revenue, never cash", () => {
    const s = projectMoneySummary({ originalContractValue: 700000, variations: [], earned: 350000, invoiced: 550000, received: 550000, costs: 210000 });
    expect(s.actualProfit.toNumber()).toBe(140000);
    expect(s.profitMargin!.toNumber()).toBe(40);
  });
});
