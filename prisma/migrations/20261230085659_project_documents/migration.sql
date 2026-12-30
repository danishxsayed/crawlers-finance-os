-- AlterTable
ALTER TABLE "documents" ADD COLUMN     "category" TEXT,
ADD COLUMN     "deleted_at" TIMESTAMP(3),
ADD COLUMN     "deleted_by_id" TEXT;
