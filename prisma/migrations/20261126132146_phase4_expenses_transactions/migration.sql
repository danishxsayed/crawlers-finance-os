-- AlterTable
ALTER TABLE "expenses" ALTER COLUMN "expense_number" DROP NOT NULL;

-- AlterTable
ALTER TABLE "financial_accounts" ADD COLUMN     "notes" TEXT;

-- AlterTable
ALTER TABLE "transactions" ADD COLUMN     "counterparty" TEXT;

-- Phase 4 guards
ALTER TABLE expense_allocations ADD CONSTRAINT expense_allocations_positive CHECK (allocation_amount > 0);
ALTER TABLE financial_accounts ADD CONSTRAINT financial_accounts_opening_valid CHECK (opening_balance >= -100000000000);
