-- AlterTable
ALTER TABLE "project_milestones" ADD COLUMN     "percentage" DECIMAL(7,4);
ALTER TABLE project_milestones ADD CONSTRAINT milestones_percentage_valid CHECK (percentage IS NULL OR (percentage > 0 AND percentage <= 100));
