/**
 * Phase 2 against PostgreSQL: clients, projects, milestone plan, activation,
 * variations, monthly revenue, cancellation, company isolation, permissions.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { createClient, getClient, listClients, updateClient } from "@/modules/clients/client.service";
import {
  activateProject, cancelProject, changeProjectStatus, createProject, createVariation, decideVariation, getProject,
  getProjectSummary, listProjects, recogniseServiceMonths, updateDraftProject,
} from "@/modules/projects/project.service";
import { confirmMilestone, markMilestoneComplete } from "@/modules/projects/milestone.service";

const url = process.env.TEST_DATABASE_URL;
const d = (s: string) => new Date(s + "T00:00:00Z");

describe.skipIf(!url)("clients & projects", () => {
  const db = new PrismaClient({ datasourceUrl: url });
  const sfx = Math.random().toString(36).slice(2, 7);
  let founder = { userId: "", role: "FOUNDER" as const, companyId: "" };
  let fm = { userId: "", role: "FINANCE_MANAGER" as const, companyId: "" };
  let acc = { userId: "", role: "ACCOUNTANT" as const, companyId: "" };
  let other = { userId: "", role: "FOUNDER" as const, companyId: "" };
  let clientId = "";
  let projectId = "";

  const milestones = [
    { milestoneName: "Advance", amount: "2,00,000", isBillingOnly: true },
    { milestoneName: "Design", amount: "150000" },
    { milestoneName: "Development", amount: "200000" },
    { milestoneName: "Final delivery", amount: "150000", isFinal: true },
  ];
  const base = () => ({
    clientId, projectCode: "APP-" + sfx, projectName: "Acme App", projectType: "MOBILE_APP_DEVELOPMENT" as const,
    billingType: "MILESTONE" as const, contractValue: "7,00,000", startDate: "2026-11-01", milestones,
    estimatedDevCost: "250000", estimatedContractorCost: "", estimatedOtherCost: "20000",
  });

  beforeAll(async () => {
    const mk = async (name: string) => (await db.company.create({ data: { name: name + sfx, legalName: name } })).id;
    const c1 = await mk("Crawlers");
    const c2 = await mk("Other");
    const user = async (n: string) => (await db.user.create({ data: { name: n, email: `${n}-${sfx}@x.in` } })).id;
    founder = { userId: await user("f"), role: "FOUNDER", companyId: c1 };
    fm = { userId: await user("m"), role: "FINANCE_MANAGER", companyId: c1 };
    acc = { userId: await user("a"), role: "ACCOUNTANT", companyId: c1 };
    other = { userId: await user("o"), role: "FOUNDER", companyId: c2 };
    for (const a of [founder, fm, acc, other]) await db.companyUser.create({ data: { companyId: a.companyId, userId: a.userId, role: a.role } });
  });
  afterAll(() => db.$disconnect());

  it("validates and creates clients (GST rules)", async () => {
    const good = { clientName: "Acme Pvt Ltd", clientType: "BUSINESS" as const, gstTreatment: "REGISTERED" as const, country: "IN", stateCode: "29", gstin: "29ABCDE1234F1Z5" };
    await expect(createClient(fm, { ...good, gstin: "" })).rejects.toThrow(/GSTIN/);
    await expect(createClient(fm, { ...good, stateCode: "27" })).rejects.toThrow(/doesn't match/);
    await expect(createClient(fm, { ...good, stateCode: "" })).rejects.toThrow(/state/);
    await expect(createClient(acc, good)).rejects.toThrow(/Permission/);
    const c = await createClient(fm, good, db);
    clientId = c.id;
    const us = await createClient(fm, { clientName: "Marlowe Inc", clientType: "INTERNATIONAL_BUSINESS", gstTreatment: "EXPORT_LUT", country: "US", stateCode: "29" }, db);
    expect(us.stateCode).toBeNull();
    await updateClient(fm, c.id, { ...good, phone: "9738738578" }, db);
    expect((await listClients(acc, { q: "acme" }, db)).map((x) => x.id)).toEqual([c.id]);
  });

  it("creates a draft project; plan must add up before activation", async () => {
    await expect(createProject(fm, { ...base(), milestones: [...milestones, { milestoneName: "X", amount: "1", isFinal: true }] }, db)).rejects.toThrow(/one milestone/);
    const p = await createProject(fm, { ...base(), milestones: milestones.slice(0, 3) }, db);
    projectId = p.id;
    await expect(createProject(fm, base(), db)).rejects.toThrow(/already used/);
    await expect(activateProject(fm, p.id, db)).rejects.toThrow(/Permission/); // FM cannot approve
    await expect(activateProject(founder, p.id, db)).rejects.toThrow(/add up|final/);
    await updateDraftProject(fm, p.id, base(), db);
    await activateProject(founder, p.id, db);
    await expect(updateDraftProject(fm, p.id, base(), db)).rejects.toThrow(/draft/);
    const s = await getProjectSummary(founder, p.id, db);
    expect(s.revisedContractValue.toNumber()).toBe(700000);
    expect(s.estimatedProfit?.toNumber()).toBe(430000);
  });

  it("milestones can be entered as % of the contract (amount worked out on the server)", async () => {
    const p = await createProject(fm, {
      ...base(), projectCode: "PCT-" + sfx,
      milestones: [
        { milestoneName: "Advance", unit: "PERCENT", percentage: "30", isBillingOnly: true },
        { milestoneName: "Design", unit: "PERCENT", percentage: "33.33" },
        { milestoneName: "Development", unit: "AMOUNT", amount: "1,23,340" },
        { milestoneName: "Final", unit: "PERCENT", percentage: "19.05", isFinal: true },
      ],
    }, db);
    const ms = await db.projectMilestone.findMany({ where: { projectId: p.id }, orderBy: { sequence: "asc" } });
    expect(ms.map((m) => m.amount.toString())).toEqual(["210000", "233310", "123340", "133350"]);
    expect(ms.map((m) => m.percentage?.toString() ?? null)).toEqual(["30", "33.33", null, "19.05"]);
    await activateProject(founder, p.id, db); // adds up to 7,00,000 exactly
    await expect(createProject(fm, { ...base(), projectCode: "PCT2-" + sfx, milestones: [{ milestoneName: "X", unit: "PERCENT", percentage: "140", isFinal: true }] }, db)).rejects.toThrow(/percentage/);
  });

  it("variations: only approved ones count; + adds a milestone, − trims the final", async () => {
    const v1 = await createVariation(fm, projectId, { description: "Admin panel", amount: "50000" }, db);
    const v2 = await createVariation(fm, projectId, { description: "Drop chat", amount: "-20000" }, db);
    const v3 = await createVariation(fm, projectId, { description: "Maybe", amount: "90000" }, db);
    expect((await getProjectSummary(founder, projectId, db)).revisedContractValue.toNumber()).toBe(700000);
    await expect(decideVariation(fm, v1.id, true, db)).rejects.toThrow(/Permission/);
    await decideVariation(founder, v1.id, true, db);
    await decideVariation(founder, v2.id, true, db);
    await decideVariation(founder, v3.id, false, db);
    await expect(decideVariation(founder, v3.id, true, db)).rejects.toThrow(/already/);
    const { project, summary } = (await getProject(founder, projectId, db))!;
    expect(summary.revisedContractValue.toNumber()).toBe(730000);
    expect(project.milestones.find((m) => m.milestoneName.startsWith("Variation 1"))?.amount.toString()).toBe("50000");
    expect(project.milestones.find((m) => m.isFinal)?.amount.toString()).toBe("130000");
    const total = project.milestones.reduce((a, m) => a + Number(m.amount), 0);
    expect(total).toBe(730000); // plan still adds up
  });

  it("cannot complete with open milestones; completes after all confirmed", async () => {
    await expect(changeProjectStatus(fm, projectId, "COMPLETED", db)).rejects.toThrow(/Confirm these/);
    const { project } = (await getProject(founder, projectId, db))!;
    const work = project.milestones.filter((m) => !m.isBillingOnly);
    for (const m of work.filter((x) => !x.isFinal)) {
      await markMilestoneComplete(acc, m.id, db);
      await confirmMilestone(fm, m.id, d("2026-11-20"), db);
    }
    const fin = work.find((m) => m.isFinal)!;
    await markMilestoneComplete(acc, fin.id, db);
    await confirmMilestone(founder, fin.id, d("2026-11-25"), db);
    expect((await getProjectSummary(founder, projectId, db)).earned.toNumber()).toBe(730000);
    await changeProjectStatus(fm, projectId, "COMPLETED", db);
    const list = await listProjects(acc, { status: "COMPLETED" }, db);
    expect(list[0]).toMatchObject({ progress: 100, milestonesDone: 4, milestonesTotal: 4 });
  });

  it("monthly retainer earns per finished month, once", async () => {
    const p = await createProject(fm, {
      clientId, projectCode: "SEO-" + sfx, projectName: "SEO retainer", projectType: "SEO", billingType: "MONTHLY",
      contractValue: "240000", monthlyFee: "20000", startDate: "2026-08-10", expectedCompletionDate: "2027-07-31",
    }, db);
    await activateProject(founder, p.id, db);
    expect((await recogniseServiceMonths(fm, p.id, d("2026-11-26"), db)).length).toBe(3); // Aug, Sep, Oct
    expect((await recogniseServiceMonths(fm, p.id, d("2026-11-30"), db)).length).toBe(1); // Nov
    expect((await recogniseServiceMonths(fm, p.id, d("2026-11-30"), db)).length).toBe(0);
    expect((await getProjectSummary(founder, p.id, db)).earned.toNumber()).toBe(80000);
    await expect(recogniseServiceMonths(acc, p.id, d("2026-12-31"), db)).rejects.toThrow(/Permission/);
  });

  it("cancellation: founder only; advance kept becomes earned", async () => {
    const p = await createProject(fm, { ...base(), projectCode: "CAN-" + sfx }, db);
    await activateProject(founder, p.id, db);
    // Simulate an issued + paid advance invoice of 2L (Phase 3 will do this through the UI)
    const inv = await db.invoice.create({
      data: {
        companyId: founder.companyId, clientId, projectId: p.id, documentType: "ADVANCE_INVOICE", invoiceNumber: "T-ADV-" + sfx,
        invoiceDate: d("2026-11-01"), taxType: "NONE", subtotal: "200000", taxableAmount: "200000", taxAmount: "0",
        totalAmount: "200000", totalAmountBase: "200000", amountPaid: "200000", balanceDue: "0", status: "PAID", createdById: founder.userId,
      },
    });
    const acct = await db.financialAccount.create({ data: { companyId: founder.companyId, accountName: "HDFC " + sfx, accountType: "CURRENT", openingDate: d("2026-04-01") } });
    const pay = await db.payment.create({
      data: {
        companyId: founder.companyId, clientId, receiptNumber: "R-" + sfx, paymentDate: d("2026-11-02"), amountReceived: "200000",
        grossAmount: "200000", amountReceivedBase: "200000", paymentMethod: "BANK_TRANSFER", financialAccountId: acct.id,
        unallocatedAmount: "0", createdById: founder.userId,
      },
    });
    await db.paymentAllocation.create({ data: { companyId: founder.companyId, paymentId: pay.id, invoiceId: inv.id, allocatedAmount: "200000", createdById: founder.userId } });
    expect((await getProjectSummary(founder, p.id, db)).advanceHeld.toNumber()).toBe(200000);

    await expect(cancelProject(fm, p.id, "KEEP", "Client stopped", d("2026-11-26"), db)).rejects.toThrow(/Permission/);
    await expect(cancelProject(founder, p.id, "KEEP", "", d("2026-11-26"), db)).rejects.toThrow(/reason/);
    const r = await cancelProject(founder, p.id, "KEEP", "Client stopped", d("2026-11-26"), db);
    expect(r.keptAsFee.toNumber()).toBe(200000);
    const s = await getProjectSummary(founder, p.id, db);
    expect([s.earned.toNumber(), s.advanceHeld.toNumber()]).toEqual([200000, 0]);
  });

  it("another company cannot see or touch our data", async () => {
    expect(await getClient(other, clientId, db)).toBeNull();
    expect(await getProject(other, projectId, db)).toBeNull();
    expect(await listProjects(other, {}, db)).toEqual([]);
    await expect(createVariation(other, projectId, { description: "hack", amount: "1" }, db)).rejects.toThrow(/not found/);
    await expect(createProject(other, { ...base(), projectCode: "X-" + sfx }, db)).rejects.toThrow(/Client not found/);
  });
});
