/**
 * Supporting documents (bills, receipts, contracts) — PRD §15.4.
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

const MAX_BYTES = 10 * 1024 * 1024;
const TYPES: Record<string, (b: Buffer) => boolean> = {
  "application/pdf": (b) => b.subarray(0, 4).toString() === "%PDF",
  "image/png": (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8,
  "image/webp": (b) => b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP",
};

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

export async function uploadDocument(ctx: Ctx, type: DocEntity, entityId: string, file: File, db: PrismaClient = prisma) {
  await assertEntity(ctx, type, entityId, "edit", db);
  if (!file || file.size === 0) throw new DocumentError("Choose a file");
  if (file.size > MAX_BYTES) throw new DocumentError("File is larger than 10 MB");
  const buf = Buffer.from(await file.arrayBuffer());
  const mime = Object.keys(TYPES).find((m) => TYPES[m](buf));
  if (!mime) throw new DocumentError("Only PDF, JPG, PNG or WebP files");
  const key = `${ctx.companyId}/${randomUUID()}`;
  const full = path.join(storageDir(), key);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, buf, { mode: 0o600 });
  const doc = await db.document.create({
    data: {
      companyId: ctx.companyId, relatedEntityType: type, relatedEntityId: entityId, fileName: file.name.replace(/[^\w.\- ()]/g, "_").slice(0, 120) || "document",
      fileKey: key, mimeType: mime, sizeBytes: buf.length, uploadedById: ctx.userId,
    },
  });
  await writeAudit(db, { companyId: ctx.companyId, userId: ctx.userId, action: "document.upload", entityType: type, entityId, newValues: { documentId: doc.id, fileName: doc.fileName } });
  return doc;
}

export async function readDocument(ctx: Ctx, id: string, db: PrismaClient = prisma) {
  const doc = await db.document.findFirst({ where: { id, companyId: ctx.companyId } });
  if (!doc) return null;
  await assertEntity(ctx, doc.relatedEntityType as DocEntity, doc.relatedEntityId, "view", db);
  const full = path.join(storageDir(), doc.fileKey);
  if (!full.startsWith(path.resolve(storageDir()))) return null;
  return { doc, buffer: await readFile(full) };
}
