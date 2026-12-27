import { prisma } from "@/lib/db/prisma";
import { can, type Actor } from "@/lib/permissions";
import { ensureExpenseCategories } from "./expense.service";

export async function expenseFormData(ctx: Actor & { companyId: string }) {
  await ensureExpenseCategories(ctx.companyId);
  const [categories, projects, vendors, settings] = await Promise.all([
    prisma.expenseCategory.findMany({
      where: { companyId: ctx.companyId, isActive: true, ...(can(ctx, "restricted.view") ? {} : { isRestricted: false }) },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.project.findMany({ where: { companyId: ctx.companyId, archivedAt: null, status: { in: ["ACTIVE", "ON_HOLD", "COMPLETED"] } }, select: { id: true, projectName: true }, orderBy: { projectName: "asc" } }),
    prisma.vendor.findMany({ where: { companyId: ctx.companyId, isArchived: false }, select: { name: true }, orderBy: { name: "asc" } }),
    prisma.companySettings.findUnique({ where: { companyId: ctx.companyId } }),
  ]);
  return { categories, projects, vendors: vendors.map((v) => v.name), threshold: settings?.expenseApprovalThreshold.toString() ?? "10000" };
}
