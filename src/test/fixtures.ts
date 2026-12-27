/** Shared setup for database tests: one fresh company with a founder, FM and accountant. */
import { PrismaClient } from "@prisma/client";
import { createClient } from "@/modules/clients/client.service";
import { activateProject, createProject } from "@/modules/projects/project.service";
import { approveAndIssueInvoice, saveDraftInvoice, submitInvoice } from "@/modules/invoices/invoice.service";
import { saveAccount } from "@/modules/transactions/transaction.service";

export const TEST_URL = process.env.TEST_DATABASE_URL;
export const d = (s: string) => new Date(s + "T00:00:00Z");
export const n = (x: { toString(): string } | null | undefined) => Number(x?.toString() ?? NaN);

export type Role = "FOUNDER" | "FINANCE_MANAGER" | "ACCOUNTANT";
export type TestActor = { userId: string; role: Role; companyId: string };

export async function makeCompany(db: PrismaClient, label = "T") {
  const sfx = Math.random().toString(36).slice(2, 8);
  const company = await db.company.create({ data: { name: `${label} ${sfx}`, legalName: "Crawlers Technologies Pvt Ltd", gstin: "29AAKCC3146J1ZE", stateCode: "29", settings: { create: {} } } });
  const mk = async (name: string, role: Role, extra: { canViewRestricted?: boolean } = {}) => {
    const u = await db.user.create({ data: { name, email: `${name.toLowerCase()}-${sfx}@x.in` } });
    await db.companyUser.create({ data: { companyId: company.id, userId: u.id, role, ...extra } });
    return { userId: u.id, role, companyId: company.id } as TestActor;
  };
  const founder = await mk("Founder", "FOUNDER");
  const fm = await mk("Finance", "FINANCE_MANAGER");
  const acc = await mk("Accountant", "ACCOUNTANT");
  const client = await createClient(fm, { clientName: "Danish", clientType: "BUSINESS", gstTreatment: "UNREGISTERED", country: "IN", stateCode: "29" }, db);
  const bank = await saveAccount(founder, { accountName: "Bank", accountType: "CURRENT", openingBalance: "100000", openingDate: "2026-04-01" }, undefined, db);
  const cash = await saveAccount(founder, { accountName: "Cash", accountType: "CASH", openingBalance: "0", openingDate: "2026-04-01" }, undefined, db);
  let pc = 0;
  /** Active milestone project; milestones default to one final milestone for the full value. */
  const project = async (value = "100000", milestones?: { milestoneName: string; amount: string; isFinal?: boolean; isBillingOnly?: boolean }[]) => {
    const p = await createProject(fm, {
      clientId: client.id, projectCode: `P${sfx}${pc++}`, projectName: `Project ${pc}`, projectType: "WEBSITE_DEVELOPMENT", billingType: "MILESTONE",
      contractValue: value, startDate: "2026-12-01", milestones: milestones ?? [{ milestoneName: "All work", amount: value, isFinal: true }],
    }, db);
    await activateProject(founder, p.id, db);
    return db.project.findUniqueOrThrow({ where: { id: p.id }, include: { milestones: { orderBy: { sequence: "asc" } } } });
  };
  /** Issued invoice (0% GST unless given) for a project or standalone. */
  const invoice = async (amount: string, opts: { projectId?: string; gst?: string; type?: string; date?: string; due?: string; milestoneId?: string } = {}) => {
    const inv = await saveDraftInvoice(fm, {
      documentType: opts.type ?? "TAX_INVOICE", clientId: client.id, projectId: opts.projectId, invoiceDate: opts.date ?? "2026-12-02", dueDate: opts.due ?? "2027-01-31",
      lines: [{ description: "Work", quantity: "1", unitPrice: amount, gstRate: opts.gst ?? "0", milestoneId: opts.milestoneId }],
    }, undefined, db);
    await submitInvoice(fm, inv.id, db);
    await approveAndIssueInvoice(founder, inv.id, db, d(opts.date ?? "2026-12-02"));
    return db.invoice.findUniqueOrThrow({ where: { id: inv.id } });
  };
  return { company, founder, fm, acc, client, bank, cash, project, invoice, sfx };
}
