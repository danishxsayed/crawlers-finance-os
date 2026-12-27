/**
 * Cash flow (PRD §10.3). Account balances are always calculated from
 * transactions — never stored — so they cannot drift.
 *
 * Classification:
 *  - Bank transfers move money between our own accounts: they change account
 *    balances but are NOT inflow/outflow for the company.
 *  - Founder withdrawals, owner contributions and loans are cash movements but
 *    NOT revenue or expense.
 */
import { Decimal, round2, sum, type MoneyInput } from "./money";

export type TransactionType =
  | "CLIENT_PAYMENT"
  | "EXPENSE_PAYMENT"
  | "REFUND"
  | "FOUNDER_WITHDRAWAL"
  | "OWNER_CONTRIBUTION"
  | "LOAN_RECEIVED"
  | "LOAN_REPAYMENT"
  | "BANK_TRANSFER"
  | "OTHER_INCOME"
  | "OTHER_EXPENSE";

export interface TxLike {
  financialAccountId: string;
  transactionType: TransactionType;
  direction: "IN" | "OUT";
  transactionDate: Date;
  amountBase: MoneyInput;
  status: "POSTED" | "VOID";
}

export const OPERATING_TYPES: TransactionType[] = [
  "CLIENT_PAYMENT",
  "EXPENSE_PAYMENT",
  "REFUND",
  "OTHER_INCOME",
  "OTHER_EXPENSE",
];
export const FINANCING_TYPES: TransactionType[] = [
  "FOUNDER_WITHDRAWAL",
  "OWNER_CONTRIBUTION",
  "LOAN_RECEIVED",
  "LOAN_REPAYMENT",
];

const signed = (t: TxLike) => (t.direction === "IN" ? round2(t.amountBase) : round2(t.amountBase).negated());

export function accountBalance(openingBalance: MoneyInput, txs: TxLike[], accountId: string, asOf?: Date): Decimal {
  const relevant = txs.filter(
    (t) => t.status === "POSTED" && t.financialAccountId === accountId && (!asOf || t.transactionDate <= asOf),
  );
  return round2(openingBalance).plus(sum(relevant.map(signed)));
}

/** Cash flow statement for a period, across all accounts. */
export function cashFlowSummary(input: {
  openingBalance: MoneyInput; // all accounts at period start
  txs: TxLike[]; // posted transactions inside the period
}) {
  const posted = input.txs.filter((t) => t.status === "POSTED");
  const pick = (types: TransactionType[], dir: "IN" | "OUT") =>
    sum(posted.filter((t) => types.includes(t.transactionType) && t.direction === dir).map((t) => t.amountBase));

  const operatingIn = pick(OPERATING_TYPES, "IN");
  const operatingOut = pick(OPERATING_TYPES, "OUT");
  const financingIn = pick(FINANCING_TYPES, "IN");
  const financingOut = pick(FINANCING_TYPES, "OUT");
  const transfersIn = pick(["BANK_TRANSFER"], "IN");
  const transfersOut = pick(["BANK_TRANSFER"], "OUT");

  const cashReceived = operatingIn.plus(financingIn);
  const cashPaid = operatingOut.plus(financingOut);
  const netCashMovement = cashReceived.minus(cashPaid);
  return {
    openingBalance: round2(input.openingBalance),
    operatingIn,
    operatingOut,
    financingIn,
    financingOut,
    cashReceived,
    cashPaid,
    /** Should be zero when both legs are recorded; non-zero means a broken transfer. */
    transferImbalance: transfersIn.minus(transfersOut),
    netCashMovement,
    closingBalance: round2(input.openingBalance).plus(netCashMovement).plus(transfersIn.minus(transfersOut)),
  };
}
