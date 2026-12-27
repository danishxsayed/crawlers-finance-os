import { describe, expect, it } from "vitest";
import { splitExpense } from "../expense-allocation";
import { financialYearLabel, formatDocumentNumber } from "../numbering";
import { accountBalance, cashFlowSummary, type TxLike } from "../cashflow";

const day = (s: string) => new Date(s + "T00:00:00Z");

describe("expense split (PRD §9.5)", () => {
  it("₹10,000 hosting 50/30/20", () => {
    const rows = splitExpense(10000, [{ projectId: "A", percentage: 50 }, { projectId: "B", percentage: 30 }, { projectId: null, percentage: 20 }]);
    expect(rows.map((r) => r.amount.toNumber())).toEqual([5000, 3000, 2000]);
  });
  it("puts the rounding paisa on the last row", () => {
    const rows = splitExpense(100, [{ projectId: "A", percentage: "33.333333" }, { projectId: "B", percentage: "33.333333" }, { projectId: null, percentage: "33.333334" }]);
    expect(rows.map((r) => r.amount.toFixed(2))).toEqual(["33.33", "33.33", "33.34"]);
  });
  it("no split -> all overhead", () => {
    expect(splitExpense(500, [])).toEqual([{ projectId: null, percentage: null, amount: expect.anything() }]);
  });
  it("rejects bad splits", () => {
    expect(() => splitExpense(100, [{ projectId: "A", percentage: 60 }, { projectId: "B", percentage: 30 }])).toThrow(/100/);
    expect(() => splitExpense(100, [{ projectId: "A", amount: 60 }, { projectId: "B", amount: 30 }])).toThrow();
    expect(() => splitExpense(100, [{ projectId: "A", amount: 60 }, { projectId: "B", percentage: 40 }])).toThrow();
  });
});

describe("numbering (PRD §7.5)", () => {
  it("Indian financial year", () => {
    expect(financialYearLabel(day("2026-04-01"))).toBe("2026-27");
    expect(financialYearLabel(day("2027-03-31"))).toBe("2026-27");
    expect(financialYearLabel(day("2026-03-31"))).toBe("2025-26");
  });
  it("formats", () => {
    expect(formatDocumentNumber("CT/INV", "2026-27", 1)).toBe("CT/INV/2026-27/0001");
  });
});

describe("cash flow (PRD §10.3)", () => {
  const tx = (o: Partial<TxLike>): TxLike => ({ financialAccountId: "hdfc", transactionType: "CLIENT_PAYMENT", direction: "IN", transactionDate: day("2026-11-05"), amountBase: 0, status: "POSTED", ...o });
  const txs: TxLike[] = [
    tx({ amountBase: 200000 }),
    tx({ transactionType: "EXPENSE_PAYMENT", direction: "OUT", amountBase: 50000 }),
    tx({ transactionType: "FOUNDER_WITHDRAWAL", direction: "OUT", amountBase: 30000 }),
    tx({ transactionType: "BANK_TRANSFER", direction: "OUT", amountBase: 40000 }),
    tx({ financialAccountId: "cash", transactionType: "BANK_TRANSFER", direction: "IN", amountBase: 40000 }),
    tx({ amountBase: 999999, status: "VOID" }),
  ];
  it("transfers are not inflow/outflow, withdrawals are not expenses", () => {
    const s = cashFlowSummary({ openingBalance: 100000, txs });
    expect(s.operatingIn.toNumber()).toBe(200000);
    expect(s.operatingOut.toNumber()).toBe(50000);
    expect(s.financingOut.toNumber()).toBe(30000);
    expect(s.transferImbalance.toNumber()).toBe(0);
    expect(s.netCashMovement.toNumber()).toBe(120000);
    expect(s.closingBalance.toNumber()).toBe(220000);
  });
  it("balances per account, ignoring void rows", () => {
    expect(accountBalance(100000, txs, "hdfc").toNumber()).toBe(180000);
    expect(accountBalance(0, txs, "cash").toNumber()).toBe(40000);
  });
});
