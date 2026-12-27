-- CreateEnum
CREATE TYPE "CommissionMode" AS ENUM ('PERCENT', 'AMOUNT');

-- CreateEnum
CREATE TYPE "CommissionPayoutRule" AS ENUM ('PROPORTIONAL', 'STEPS', 'ON_FULL_PAYMENT');

-- AlterTable
ALTER TABLE "company_settings" ADD COLUMN     "signature_has_text" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "signature_image" BYTEA,
ADD COLUMN     "signature_mime" TEXT;

-- AlterTable
ALTER TABLE "expenses" ADD COLUMN     "commission_id" TEXT;

-- CreateTable
CREATE TABLE "agents" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "pan" TEXT,
    "notes" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_commissions" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "agent_id" TEXT NOT NULL,
    "mode" "CommissionMode" NOT NULL,
    "value" DECIMAL(18,4) NOT NULL,
    "payout_rule" "CommissionPayoutRule" NOT NULL DEFAULT 'PROPORTIONAL',
    "payout_steps" JSONB,
    "notes" TEXT,
    "created_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "project_commissions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "agents_company_id_name_key" ON "agents"("company_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "project_commissions_project_id_key" ON "project_commissions"("project_id");

-- CreateIndex
CREATE INDEX "project_commissions_company_id_agent_id_idx" ON "project_commissions"("company_id", "agent_id");

-- CreateIndex
CREATE INDEX "expenses_commission_id_idx" ON "expenses"("commission_id");

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_commission_id_fkey" FOREIGN KEY ("commission_id") REFERENCES "project_commissions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agents" ADD CONSTRAINT "agents_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_commissions" ADD CONSTRAINT "project_commissions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_commissions" ADD CONSTRAINT "project_commissions_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_commissions" ADD CONSTRAINT "project_commissions_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Guards
ALTER TABLE "project_commissions" ADD CONSTRAINT "project_commissions_value_positive" CHECK ("value" > 0);
ALTER TABLE "project_commissions" ADD CONSTRAINT "project_commissions_percent_max" CHECK ("mode" <> 'PERCENT' OR "value" <= 100);
