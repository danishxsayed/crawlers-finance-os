-- AlterTable
ALTER TABLE "companies" ADD COLUMN     "email" TEXT,
ADD COLUMN     "pan" TEXT,
ADD COLUMN     "phone" TEXT,
ADD COLUMN     "website" TEXT;

-- AlterTable
ALTER TABLE "company_settings" ADD COLUMN     "signatory_name" TEXT;

-- CreateTable
CREATE TABLE "document_sequences" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "financial_year" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "next_number" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "document_sequences_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "document_sequences_company_id_key_financial_year_key" ON "document_sequences"("company_id", "key", "financial_year");

-- Phase 3 guards
ALTER TABLE document_sequences ADD CONSTRAINT document_sequences_positive CHECK (next_number >= 1);
ALTER TABLE invoices ADD CONSTRAINT invoices_totals_valid
  CHECK (total_amount >= 0 AND tax_amount >= 0 AND amount_paid + amount_credited <= total_amount);
