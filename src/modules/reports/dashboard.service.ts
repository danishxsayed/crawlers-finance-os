/**
 * Dashboard KPIs (PRD §4.1). Every number is calculated from source records,
 * scoped to the actor's company, in base currency (INR).
 */
import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { D, round2 } from "@/lib/financial/money";
import { revisedContractValue } from "@/lib/financial/revenue";

export interface DateRange {
  from: Date;
  to: Date;
}

/** Current Indian financial year: 1 April – 31 March. */
export function currentFinancialYear(today = new Date(), startMonth = 4): DateRange {
  const y = today.getUTCMonth() + 1 >= startMonth ? today.getUTCFullYear() : today.getUTCFullYear() - 1;
  return { from: new Date(Date.UTC(y, startMonth - 1, 1)), to: new Date(Date.UTC(y + 1, startMonth - 1, 0)) };
}

export async function getDashboardKpis(companyId: string, range: DateRange, db: PrismaClient = prisma) {
  const [projects, earned, received, pending, expenses, txs] = await Promise.all([
    db.project.findMany({
      where: { companyId, status: { in: ["ACTIVE", "ON_HOLD", "COMPLETED"] } },
      select: { contractValue: true, variations: { select: { amount: true, status: true } } },
    }),
    db.revenueEntry.aggregate({
      where: { companyId, earnedOn: { gte: range.from, lte: range.to } },
      _sum: { amountBase: true },
    }),
    db.payment.aggregate({
      where: { companyId, status: "POSTED", paymentDate: { gte: range.from, lte: range.to } },
      _sum: { amountReceivedBase: true },
    }),
    db.invoice.aggregate({
      where: {
        companyId,
        status: { in: ["ISSUED", "PARTIALLY_PAID", "OVERDUE"] },
        documentType: { in: ["TAX_INVOICE", "ADVANCE_INVOICE", "FINAL_INVOICE", "DEBIT_NOTE"] },
      },
      _sum: { balanceDue: true },
    }),
    db.expense.aggregate({
      where: { companyId, approvalStatus: "APPROVED", expenseDate: { gte: range.from, lte: range.to } },
      _sum: { amountBase: true },
    }),
    db.transaction.groupBy({
      by: ["direction"],
      where: {
        companyId,
        status: "POSTED",
        transactionType: { not: "BANK_TRANSFER" },
        transactionDate: { gte: range.from, lte: range.to },
      },
      _sum: { amountBase: true },
    }),
  ]);

  const contractValue = projects.reduce(
    (acc, p) => acc.plus(revisedContractValue(p.contractValue.toString(), p.variations.map((v) => ({ ...v, amount: v.amount.toString() })))),
    D(0),
  );
  const cashIn = D(txs.find((t) => t.direction === "IN")?._sum.amountBase?.toString());
  const cashOut = D(txs.find((t) => t.direction === "OUT")?._sum.amountBase?.toString());

  return {
    contractValue: round2(contractValue),
    revenueEarned: round2(D(earned._sum.amountBase?.toString())),
    moneyReceived: round2(D(received._sum.amountReceivedBase?.toString())),
    pendingPayments: round2(D(pending._sum.balanceDue?.toString())),
    totalExpenses: round2(D(expenses._sum.amountBase?.toString())),
    netCashMovement: round2(cashIn.minus(cashOut)),
  };
}
