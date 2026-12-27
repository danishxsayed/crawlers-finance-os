/**
 * Clients (PRD §6). Every query is scoped to the actor's company.
 */
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { assertCan, type Actor } from "@/lib/permissions";
import { GSTIN_REGEX, GST_STATES } from "@/lib/india/states";
import { blank, optionalText, parse, ValidationError } from "@/lib/validation/common";
import { D, round2, sum } from "@/lib/financial/money";
import { revisedContractValue } from "@/lib/financial/revenue";
import { writeAudit } from "@/modules/audit/audit";

type Ctx = Actor & { companyId: string };

export const clientSchema = z
  .object({
    clientName: z.string().trim().min(2, "Enter the client's name").max(200),
    companyName: optionalText(200),
    email: blank(
      z
        .string()
        .trim()
        .toLowerCase()
        .refine((s) => s === "" || z.email().safeParse(s).success, "Enter a valid email")
        .transform((s) => (s === "" ? null : s)),
    ),
    phone: optionalText(30),
    billingAddress: optionalText(500),
    country: z.string().trim().toUpperCase().length(2, "Pick a country").default("IN"),
    stateCode: optionalText(2),
    gstin: blank(
      z
        .string()
        .trim()
        .toUpperCase()
        .transform((s) => (s === "" ? null : s))
        .refine((s) => s === null || GSTIN_REGEX.test(s), "GSTIN should look like 29ABCDE1234F1Z5"),
    ),
    currency: z.string().trim().toUpperCase().length(3).default("INR"),
    clientType: z.enum(["INDIVIDUAL", "BUSINESS", "GOVERNMENT", "INTERNATIONAL_BUSINESS"]),
    gstTreatment: z.enum(["REGISTERED", "UNREGISTERED", "EXPORT_LUT", "SEZ"]),
    notes: optionalText(2000),
  })
  .superRefine((c, ctx) => {
    if (c.country === "IN") {
      if (!c.stateCode || !GST_STATES.some((s) => s.code === c.stateCode)) {
        ctx.addIssue({ code: "custom", path: ["stateCode"], message: "Pick the client's state (decides CGST/SGST or IGST)" });
      }
      if (c.gstTreatment === "EXPORT_LUT") {
        ctx.addIssue({ code: "custom", path: ["gstTreatment"], message: "Export (LUT) is only for clients outside India" });
      }
      if (c.gstTreatment === "REGISTERED" && !c.gstin) {
        ctx.addIssue({ code: "custom", path: ["gstin"], message: "Registered clients need a GSTIN (or choose Unregistered)" });
      }
      if (c.gstin && c.stateCode && c.gstin.slice(0, 2) !== c.stateCode) {
        ctx.addIssue({ code: "custom", path: ["gstin"], message: "GSTIN state code doesn't match the selected state" });
      }
    } else if (c.gstTreatment !== "EXPORT_LUT") {
      ctx.addIssue({ code: "custom", path: ["gstTreatment"], message: "Clients outside India are usually Export (LUT)" });
    }
  });

/** Raw form values; validated by clientSchema. */
export type ClientInput = Record<string, unknown>;

export async function createClient(ctx: Ctx, input: ClientInput, db: PrismaClient = prisma) {
  assertCan(ctx, "client.manage");
  const data = parse(clientSchema, input);
  if (data.country !== "IN") data.stateCode = null;
  return db.$transaction(async (tx) => {
    const client = await tx.client.create({ data: { ...data, companyId: ctx.companyId } });
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "client.create", entityType: "Client", entityId: client.id, newValues: data });
    return client;
  });
}

export async function updateClient(ctx: Ctx, id: string, input: ClientInput, db: PrismaClient = prisma) {
  assertCan(ctx, "client.manage");
  const data = parse(clientSchema, input);
  if (data.country !== "IN") data.stateCode = null;
  return db.$transaction(async (tx) => {
    const before = await tx.client.findFirst({ where: { id, companyId: ctx.companyId } });
    if (!before) throw new ValidationError({ _: "Client not found" });
    const client = await tx.client.update({ where: { id }, data });
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "client.update", entityType: "Client", entityId: id, oldValues: before, newValues: data });
    return client;
  });
}

export async function listClients(ctx: Ctx, opts: { q?: string } = {}, db: PrismaClient = prisma) {
  assertCan(ctx, "client.view");
  const q = opts.q?.trim();
  const clients = await db.client.findMany({
    where: {
      companyId: ctx.companyId,
      isArchived: false,
      ...(q
        ? { OR: [{ clientName: { contains: q, mode: "insensitive" } }, { companyName: { contains: q, mode: "insensitive" } }, { gstin: { contains: q, mode: "insensitive" } }, { email: { contains: q, mode: "insensitive" } }] }
        : {}),
    },
    include: { projects: { select: { status: true, contractValue: true, variations: { select: { amount: true, status: true } } } } },
    orderBy: { clientName: "asc" },
    take: 500,
  });
  return clients.map((c) => {
    const live = c.projects.filter((p) => p.status !== "DRAFT" && p.status !== "CANCELLED");
    return {
      ...c,
      activeProjects: c.projects.filter((p) => p.status === "ACTIVE").length,
      contractValue: sum(live.map((p) => revisedContractValue(p.contractValue.toString(), p.variations.map((v) => ({ amount: v.amount.toString(), status: v.status }))))),
    };
  });
}

export async function getClient(ctx: Ctx, id: string, db: PrismaClient = prisma) {
  assertCan(ctx, "client.view");
  const client = await db.client.findFirst({
    where: { id, companyId: ctx.companyId },
    include: {
      projects: {
        include: { variations: { select: { amount: true, status: true } }, revenueEntries: { select: { amountBase: true } } },
        orderBy: { createdAt: "desc" },
      },
    },
  });
  if (!client) return null;

  const [invoices, payments] = await Promise.all([
    db.invoice.findMany({
      where: { companyId: ctx.companyId, clientId: id, status: { notIn: ["DRAFT", "PENDING_APPROVAL", "CANCELLED"] } },
      select: { documentType: true, totalAmountBase: true, balanceDue: true, status: true },
    }),
    db.payment.findMany({
      where: { companyId: ctx.companyId, clientId: id, status: "POSTED" },
      orderBy: { paymentDate: "desc" },
      take: 50,
    }),
  ]);
  const billed = invoices.filter((i) => ["TAX_INVOICE", "ADVANCE_INVOICE", "FINAL_INVOICE", "DEBIT_NOTE"].includes(i.documentType));
  const live = client.projects.filter((p) => p.status !== "DRAFT" && p.status !== "CANCELLED");

  return {
    client,
    payments,
    summary: {
      contractValue: sum(live.map((p) => revisedContractValue(p.contractValue.toString(), p.variations.map((v) => ({ amount: v.amount.toString(), status: v.status }))))),
      earned: round2(sum(client.projects.flatMap((p) => p.revenueEntries.map((r) => r.amountBase.toString())))),
      invoiced: sum(billed.map((i) => i.totalAmountBase.toString())),
      received: sum(payments.map((p) => p.amountReceived.toString()).concat(payments.map((p) => p.tdsAmount.toString()))),
      pending: sum(billed.filter((i) => i.status !== "PAID").map((i) => i.balanceDue.toString())),
      overdue: sum(billed.filter((i) => i.status === "OVERDUE").map((i) => i.balanceDue.toString())),
      credited: sum(invoices.filter((i) => i.documentType === "CREDIT_NOTE").map((i) => i.totalAmountBase.toString())),
      activeProjects: client.projects.filter((p) => p.status === "ACTIVE").length,
      completedProjects: client.projects.filter((p) => p.status === "COMPLETED").length,
    },
  };
}

export { D };
