/** Company profile & invoice settings (Settings page). */
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { assertCan, type Actor } from "@/lib/permissions";
import { GSTIN_REGEX, GST_STATES } from "@/lib/india/states";
import { blank, money, optionalText, parse } from "@/lib/validation/common";
import { BusinessError } from "@/lib/errors";
import { writeAudit } from "@/modules/audit/audit";

type Ctx = Actor & { companyId: string };

export const profileSchema = z.object({
  name: z.string().trim().min(2).max(120),
  legalName: z.string().trim().min(2, "Enter the registered company name").max(200),
  registrationNumber: optionalText(40),
  gstin: blank(z.string().trim().toUpperCase().transform((s) => (s === "" ? null : s)).refine((s) => s === null || GSTIN_REGEX.test(s), "GSTIN should look like 29ABCDE1234F1Z5")),
  pan: blank(z.string().trim().toUpperCase().transform((s) => (s === "" ? null : s)).refine((s) => s === null || /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(s), "PAN should look like ABCDE1234F")),
  stateCode: z.string().refine((c) => GST_STATES.some((s) => s.code === c), "Pick the state of the registered office"),
  address: optionalText(500),
  email: optionalText(120),
  phone: optionalText(30),
  website: optionalText(120),
  bankDetails: optionalText(800),
  upiId: z.preprocess((v) => (typeof v === "string" ? v.trim() : v), z.string().max(100).optional().transform((s) => s || null))
    .refine((s) => s === null || /^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9.-]{1,64}$/.test(s), "A UPI ID looks like name@bank"),
  lutNumber: optionalText(60),
  invoiceTerms: optionalText(2000),
  signatoryName: optionalText(120),
  defaultSacCode: z.string().trim().regex(/^\d{4,8}$/, "SAC is 4–8 digits, e.g. 998314"),
  defaultGstRate: z.enum(["0", "5", "12", "18", "28"]),
  defaultPaymentTermsDays: z.coerce.number().int().min(0).max(180),
  expenseApprovalThreshold: money(),
  nonRefundableAdvance: z.preprocess((v) => v === "1" || v === "on" || v === true, z.boolean()),
}).superRefine((d, ctx) => {
  if (d.gstin && d.gstin.slice(0, 2) !== d.stateCode) ctx.addIssue({ code: "custom", path: ["gstin"], message: "GSTIN state code doesn't match the state" });
});

export async function getCompanyProfile(companyId: string, db: PrismaClient = prisma) {
  const company = await db.company.findUniqueOrThrow({ where: { id: companyId }, include: { settings: true } });
  const settings = company.settings ?? (await db.companySettings.create({ data: { companyId } }));
  return { company, settings };
}

export async function updateCompanyProfile(ctx: Ctx, input: Record<string, unknown>, db: PrismaClient = prisma) {
  assertCan(ctx, "settings.manage");
  const d = parse(profileSchema, input);
  return db.$transaction(async (tx) => {
    const before = await tx.company.findUniqueOrThrow({ where: { id: ctx.companyId }, include: { settings: { omit: { signatureImage: true } } } });
    await tx.company.update({
      where: { id: ctx.companyId },
      data: {
        name: d.name, legalName: d.legalName, registrationNumber: d.registrationNumber, gstin: d.gstin, pan: d.pan,
        stateCode: d.stateCode, address: d.address, email: d.email, phone: d.phone, website: d.website,
      },
    });
    const settingsData = {
      bankDetails: d.bankDetails, upiId: d.upiId, lutNumber: d.lutNumber, invoiceTerms: d.invoiceTerms, signatoryName: d.signatoryName,
      defaultSacCode: d.defaultSacCode, defaultGstRate: d.defaultGstRate, defaultPaymentTermsDays: d.defaultPaymentTermsDays,
      expenseApprovalThreshold: d.expenseApprovalThreshold, nonRefundableAdvance: d.nonRefundableAdvance,
    };
    await tx.companySettings.upsert({ where: { companyId: ctx.companyId }, update: settingsData, create: { companyId: ctx.companyId, ...settingsData } });
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "settings.update", entityType: "Company", entityId: ctx.companyId, oldValues: before, newValues: d });
  });
}

// ---------------------------------------------------------------------------
// Authorised signature printed on invoices and receipts
// ---------------------------------------------------------------------------

const SIGNATURE_MAX = 1024 * 1024;
const isPng = (b: Buffer) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
const isJpeg = (b: Buffer) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

/** Upload or replace the signature (PNG or JPEG, up to 1 MB). Pass `file` null to keep the image and only change the option. */
export async function saveSignature(ctx: Ctx, file: { bytes: Buffer } | null, hasText: boolean, db: PrismaClient = prisma) {
  assertCan(ctx, "settings.manage");
  let data: { signatureImage?: Uint8Array<ArrayBuffer>; signatureMime?: string } = {};
  if (file) {
    const b = file.bytes;
    if (!b.length) throw new BusinessError("Choose an image of the signature.");
    if (b.length > SIGNATURE_MAX) throw new BusinessError("The signature image must be under 1 MB.");
    const mime = isPng(b) ? "image/png" : isJpeg(b) ? "image/jpeg" : null;
    if (!mime) throw new BusinessError("Use a PNG or JPG image (a PNG with a transparent background looks best).");
    data = { signatureImage: new Uint8Array(b), signatureMime: mime };
  }
  await db.$transaction(async (tx) => {
    const cur = await tx.companySettings.findUnique({ where: { companyId: ctx.companyId }, select: { signatureMime: true } });
    if (!file && !cur?.signatureMime) throw new BusinessError("Upload a signature image first.");
    await tx.companySettings.upsert({ where: { companyId: ctx.companyId }, update: { ...data, signatureHasText: hasText }, create: { companyId: ctx.companyId, ...data, signatureHasText: hasText } });
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "settings.update", entityType: "Company", entityId: ctx.companyId, newValues: { signature: file ? `uploaded (${data.signatureMime}, ${file.bytes.length} bytes)` : "options changed", signatureHasText: hasText } });
  });
}

export async function removeSignature(ctx: Ctx, db: PrismaClient = prisma) {
  assertCan(ctx, "settings.manage");
  await db.$transaction(async (tx) => {
    await tx.companySettings.update({ where: { companyId: ctx.companyId }, data: { signatureImage: null, signatureMime: null } });
    await writeAudit(tx, { companyId: ctx.companyId, userId: ctx.userId, action: "settings.update", entityType: "Company", entityId: ctx.companyId, newValues: { signature: "removed" } });
  });
}

/** Default money accounts so payments can be recorded on day one. */
export async function ensureDefaultAccounts(companyId: string, db: PrismaClient = prisma) {
  const n = await db.financialAccount.count({ where: { companyId } });
  if (n > 0) return;
  const openingDate = new Date(Date.UTC(2026, 3, 1));
  await db.financialAccount.createMany({
    data: [
      { companyId, accountName: "Company Current Account", accountType: "CURRENT", openingDate },
      { companyId, accountName: "Cash", accountType: "CASH", openingDate },
      { companyId, accountName: "Payment Gateway", accountType: "PAYMENT_GATEWAY", openingDate },
    ],
    skipDuplicates: true,
  });
}
