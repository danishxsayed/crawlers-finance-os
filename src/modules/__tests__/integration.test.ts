/**
 * Integration tests against a real PostgreSQL database.
 * Run with:  TEST_DATABASE_URL=postgresql://... npm test
 * (Skipped automatically when TEST_DATABASE_URL is not set.)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { nextDocumentNumber } from "@/modules/invoices/numbering.service";
import { confirmMilestone, markMilestoneComplete } from "@/modules/projects/milestone.service";

const url = process.env.TEST_DATABASE_URL;
const d = (s: string) => new Date(s + "T00:00:00Z");

describe.skipIf(!url)("database integration", () => {
  const db = new PrismaClient({ datasourceUrl: url });
  let companyId = "";
  let founder = { userId: "", role: "FOUNDER" as const, companyId: "" };
  let accountant = { userId: "", role: "ACCOUNTANT" as const, companyId: "" };
  let projectId = "";

  beforeAll(async () => {
    const suffix = Math.random().toString(36).slice(2, 8);
    const company = await db.company.create({ data: { name: "Test Co " + suffix, legalName: "Test Co Pvt Ltd" } });
    companyId = company.id;
    const f = await db.user.create({ data: { name: "Founder", email: `f-${suffix}@x.in`} });
    const a = await db.user.create({ data: { name: "Accountant", email: `a-${suffix}@x.in`} });
    founder = { userId: f.id, role: "FOUNDER", companyId };
    accountant = { userId: a.id, role: "ACCOUNTANT", companyId };
    const client = await db.client.create({ data: { companyId, clientName: "Acme", stateCode: "29" } });
    const project = await db.project.create({
      data: {
        companyId, clientId: client.id, projectCode: "P-" + suffix, projectName: "Acme App",
        projectType: "MOBILE_APP_DEVELOPMENT", contractValue: "700000", startDate: d("2026-11-01"), status: "ACTIVE",
        milestones: {
          create: [
            { companyId, sequence: 1, milestoneName: "Advance", amount: "200000", isBillingOnly: true },
            { companyId, sequence: 2, milestoneName: "Design", amount: "150000" },
            { companyId, sequence: 3, milestoneName: "Development", amount: "200000" },
            { companyId, sequence: 4, milestoneName: "Final delivery", amount: "150000", isFinal: true },
          ],
        },
      },
    });
    projectId = project.id;
  });

  afterAll(async () => {
    await db.$disconnect();
  });

  it("issues unique, gap-free invoice numbers under concurrency", async () => {
    const results = await Promise.all(
      Array.from({ length: 15 }, () =>
        db.$transaction((tx) => nextDocumentNumber(tx, { companyId, documentType: "TAX_INVOICE", date: d("2026-11-26") })),
      ),
    );
    const numbers = results.map((r) => r.number).sort();
    expect(new Set(numbers).size).toBe(15);
    expect(numbers[0]).toBe("CT/INV/2026-27/0001");
    expect(numbers[14]).toBe("CT/INV/2026-27/0015");
  });

  it("earns revenue only on confirmation, with the advance on final delivery", async () => {
    const ms = await db.projectMilestone.findMany({ where: { projectId }, orderBy: { sequence: "asc" } });
    const [, design, dev, fin] = ms;

    await expect(confirmMilestone(accountant, design.id, d("2026-12-10"), db)).rejects.toThrow(/Permission denied/);

    await markMilestoneComplete(accountant, design.id, db);
    let earned = await db.revenueEntry.aggregate({ where: { projectId }, _sum: { amountBase: true } });
    expect(earned._sum.amountBase).toBeNull(); // completed is not earned

    await confirmMilestone(founder, design.id, d("2026-12-10"), db);
    await markMilestoneComplete(founder, dev.id, db);
    await confirmMilestone(founder, dev.id, d("2027-01-20"), db);
    await markMilestoneComplete(founder, fin.id, db);
    await confirmMilestone(founder, fin.id, d("2027-02-28"), db);

    earned = await db.revenueEntry.aggregate({ where: { projectId }, _sum: { amountBase: true } });
    expect(earned._sum.amountBase?.toString()).toBe("700000");
    const audit = await db.auditLog.count({ where: { companyId, action: "revenue.post" } });
    expect(audit).toBe(4);
  });

  it("revenue ledger and audit log are append-only in the database", async () => {
    const entry = await db.revenueEntry.findFirstOrThrow({ where: { projectId } });
    await expect(db.revenueEntry.update({ where: { id: entry.id }, data: { note: "tamper" } })).rejects.toThrow(/append-only/);
    const log = await db.auditLog.findFirstOrThrow({ where: { companyId } });
    await expect(db.auditLog.delete({ where: { id: log.id } })).rejects.toThrow(/append-only/);
  });

  it("closed periods block new revenue", async () => {
    const client = await db.client.findFirstOrThrow({ where: { companyId } });
    const p = await db.project.create({
      data: {
        companyId, clientId: client.id, projectCode: "P2-" + companyId.slice(-5), projectName: "Second",
        projectType: "SEO", contractValue: "50000", startDate: d("2026-10-01"), status: "ACTIVE",
        milestones: { create: [{ companyId, sequence: 1, milestoneName: "Audit", amount: "50000", isFinal: true }] },
      },
      include: { milestones: true },
    });
    await db.financialPeriod.create({ data: { companyId, month: d("2026-10-01"), status: "CLOSED" } });
    await markMilestoneComplete(founder, p.milestones[0].id, db);
    await expect(confirmMilestone(founder, p.milestones[0].id, d("2026-10-31"), db)).rejects.toThrow(/closed/);
  });
});
