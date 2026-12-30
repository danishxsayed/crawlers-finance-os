/**
 * Supporting documents (bills, receipts, project quotations/agreements/NDAs) — PRD §15.4.
 * Files are stored privately on the server's disk (STORAGE_DIR, default ./storage),
 * never under /public. They are only served through an authenticated route that
 * checks the viewer may see the record the file belongs to.
 * (Moving to S3-compatible private storage later only changes this file.)
 */
import "server-only";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { BusinessError } from "@/lib/errors";
import { assertCan, can, type Actor } from "@/lib/permissions";
import { writeAudit } from "@/modules/audit/audit";

type Ctx = Actor & { companyId: string };
export type DocEntity = "Expense" | "Payment" | "Project";

export class DocumentError extends BusinessError {}

export const MAX_UPLOAD_MB = 15;
const MAX_BYTES = MAX_UPLOAD_MB * 1024 * 1024;

/** Recognised by the file's first bytes (not its name), so a renamed .exe is refused. */
const SIGNED: Record<string, (b: Buffer) => boolean> = {
  "application/pdf": (b) => b.subarray(0, 4).toString() === "%PDF",
  "image/png": (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8,
  "image/webp": (b) => b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP",
};
/** Office files: zip (docx/xlsx) or the old OLE format (doc/xls), plus the right extension. */
const OFFICE: Record<string, { ext: string; zip: boolean }> = {
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": { ext: ".docx", zip: true },
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": { ext: ".xlsx", zip: true },
  "application/msword": { ext: ".doc", zip: false },
  "application/vnd.ms-excel": { ext: ".xls", zip: false },
};
const isZip = (b: Buffer) => b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
const isOle = (b: Buffer) => b.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));

/** Which kinds of file each record accepts. Bills stay PDF/photo; project files may also be Word/Excel. */
const ACCEPTS: Record<DocEntity, "basic" | "office"> = { Expense: "basic", Payment: "basic", Project: "office" };

function detectMime(buf: Buffer, fileName: string, allowOffice: boolean): string | null {
  const signed = Object.keys(SIGNED).find((m) => SIGNED[m](buf));
  if (signed) return signed;
  if (!allowOffice) return null;
  const name = fileName.toLowerCase();
  for (const [mime, o] of Object.entries(OFFICE)) {
    if (name.endsWith(o.ext) && (o.zip ? isZip(buf) : isOle(buf))) return mime;
  }
  return null;
}

export const PROJECT_DOC_CATEGORIES = { QUOTATION: "Quotation", AGREEMENT: "Agreement", NDA: "NDA", PURCHASE_ORDER: "Purchase order", OTHER: "Other" } as const;
export type ProjectDocCategory = keyof typeof PROJECT_DOC_CATEGORIES;

/** Checks a file before anything is saved (so a bad file doesn't leave a half-made project). */
export async function checkUpload(type: DocEntity, file: File) {
  if (!file || file.size === 0) throw new DocumentError("Choose a file");
  if (file.size > MAX_BYTES) throw new DocumentError(`${file.name} is larger than ${MAX_UPLOAD_MB} MB`);
  const buf = Buffer.from(await file.arrayBuffer());
  const mime = detectMime(buf, file.name, ACCEPTS[type] === "office");
  if (!mime) {
    throw new DocumentError(ACCEPTS[type] === "office" ? `${file.name}: only PDF, Word, Excel, JPG or PNG files` : "Only PDF, JPG, PNG or WebP files");
  }
  return { buf, mime };
}

const storageDir = () => process.env.STORAGE_DIR || path.join(process.cwd(), "storage");

async function assertEntity(ctx: Ctx, type: DocEntity, id: string, mode: "view" | "edit", db: PrismaClient) {
  if (type === "Expense") {
    assertCan(ctx, mode === "edit" ? "expense.record" : "expense.view");
    const e = await db.expense.findFirst({ where: { id, companyId: ctx.companyId }, include: { category: true } });
    if (!e || (e.category.isRestricted && !can(ctx, "restricted.view"))) throw new DocumentError("Not found");
  } else if (type === "Payment") {
    assertCan(ctx, mode === "edit" ? "payment.record" : "payment.view");
    if (!(await db.payment.findFirst({ where: { id, companyId: ctx.companyId } }))) throw new DocumentError("Not found");
  } else {
    assertCan(ctx, mode === "edit" ? "project.manage" : "project.view");
    if (!(await db.project.findFirst({ where: { id, companyId: ctx.companyId } }))) throw new DocumentError("Not found");
  }
}

export async function uploadDocument(
  ctx: Ctx, type: DocEntity, entityId: string, file: File, db: PrismaClient = prisma, opts: { category?: string } = {},
) {
  await assertEntity(ctx, type, entityId, "edit", db);
  const { buf, mime } = await checkUpload(type, file);
  const category = opts.category && opts.category in PROJECT_DOC_CATEGORIES ? opts.category : type === "Project" ? "OTHER" : null;
  const key = `${ctx.companyId}/${randomUUID()}`;
  const full = path.join(storageDir(), key);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, buf, { mode: 0o600 });
  const doc = await db.document.create({
    data: {
      companyId: ctx.companyId, relatedEntityType: type, relatedEntityId: entityId, fileName: file.name.replace(/[^\w.\- ()]/g, "_").slice(0, 120) || "document",
      fileKey: key, mimeType: mime, sizeBytes: buf.length, uploadedById: ctx.userId, category,
    },
  });
  await writeAudit(db, { companyId: ctx.companyId, userId: ctx.userId, action: "document.upload", entityType: type, entityId, newValues: { documentId: doc.id, fileName: doc.fileName, category } });
  return doc;
}

/** Files attached to a record, newest first, with who uploaded them. */
export async function listDocuments(ctx: Ctx, type: DocEntity, entityId: string, db: PrismaClient = prisma) {
  await assertEntity(ctx, type, entityId, "view", db);
  const docs = await db.document.findMany({
    where: { companyId: ctx.companyId, relatedEntityType: type, relatedEntityId: entityId, deletedAt: null },
    orderBy: { createdAt: "desc" },
  });
  const users = await db.user.findMany({ where: { id: { in: [...new Set(docs.map((d) => d.uploadedById))] } }, select: { id: true, name: true } });
  const name = new Map(users.map((u) => [u.id, u.name]));
  return docs.map((d) => ({ ...d, uploadedByName: name.get(d.uploadedById) ?? "—" }));
}

/** Takes a file off the record. The file itself is kept on disk and in the audit log. */
export async function removeDocument(ctx: Ctx, id: string, db: PrismaClient = prisma) {
  const doc = await db.document.findFirst({ where: { id, companyId: ctx.companyId, deletedAt: null } });
  if (!doc) throw new DocumentError("Not found");
  await assertEntity(ctx, doc.relatedEntityType as DocEntity, doc.relatedEntityId, "edit", db);
  await db.document.update({ where: { id }, data: { deletedAt: new Date(), deletedById: ctx.userId } });
  await writeAudit(db, { companyId: ctx.companyId, userId: ctx.userId, action: "document.remove", entityType: doc.relatedEntityType, entityId: doc.relatedEntityId, oldValues: { documentId: doc.id, fileName: doc.fileName } });
  return doc;
}

export async function readDocument(ctx: Ctx, id: string, db: PrismaClient = prisma) {
  const doc = await db.document.findFirst({ where: { id, companyId: ctx.companyId, deletedAt: null } });
  if (!doc) return null;
  await assertEntity(ctx, doc.relatedEntityType as DocEntity, doc.relatedEntityId, "view", db);
  const full = path.join(storageDir(), doc.fileKey);
  if (!full.startsWith(path.resolve(storageDir()))) return null;
  return { doc, buffer: await readFile(full) };
}
