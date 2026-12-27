/**
 * Seeds reference data for an existing company (run after the founder's first
 * login has created the company):  npm run db:seed
 */
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

const CATEGORIES: { name: string; isRestricted?: boolean }[] = [
  { name: "Salaries", isRestricted: true },
  { name: "Contractor Payments" },
  { name: "Software Subscriptions" },
  { name: "Hosting and Infrastructure" },
  { name: "Marketing and Advertising" },
  { name: "Office Expenses" },
  { name: "Travel" },
  { name: "Equipment" },
  { name: "Professional Fees" },
  { name: "Bank Charges" },
  { name: "Taxes" },
  { name: "Other" },
];

async function main() {
  const companies = await db.company.findMany();
  if (companies.length === 0) {
    console.log("No company yet. Open /setup in the browser to create the founder account, then run the seed again.");
    return;
  }
  for (const company of companies) {
    for (const c of CATEGORIES) {
      await db.expenseCategory.upsert({
        where: { companyId_name: { companyId: company.id, name: c.name } },
        update: {},
        create: { companyId: company.id, name: c.name, isRestricted: c.isRestricted ?? false },
      });
    }
    for (const a of [
      { accountName: "Company Current Account", accountType: "CURRENT" as const },
      { accountName: "Cash", accountType: "CASH" as const },
      { accountName: "Payment Gateway", accountType: "PAYMENT_GATEWAY" as const },
    ]) {
      await db.financialAccount.upsert({
        where: { companyId_accountName: { companyId: company.id, accountName: a.accountName } },
        update: {},
        create: { companyId: company.id, ...a, openingDate: new Date(Date.UTC(2026, 3, 1)) },
      });
    }
    await db.companySettings.upsert({ where: { companyId: company.id }, update: {}, create: { companyId: company.id } });
    console.log(`Seeded ${company.name}`);
  }
}

main().finally(() => db.$disconnect());
