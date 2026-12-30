/**
 * Project documents: quotation, agreement, NDA and other files kept with a project.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { makeCompany, TEST_URL } from "@/test/fixtures";
import { checkUpload, listDocuments, readDocument, removeDocument, uploadDocument } from "@/modules/documents/document.service";

const pdf = (name = "Quotation.pdf") => new File([Buffer.from("%PDF-1.7 quotation")], name);
// A .docx is a zip file: "PK\x03\x04…"
const docx = (name = "Agreement.docx") => new File([Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("word/document.xml")])], name);
const oldDoc = (name = "NDA.doc") => new File([Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.from("ole")])], name);

describe.skipIf(!TEST_URL)("project documents", () => {
  const db = new PrismaClient({ datasourceUrl: TEST_URL });
  let t: Awaited<ReturnType<typeof makeCompany>>;
  let projectId = "";
  beforeAll(async () => {
    process.env.STORAGE_DIR = mkdtempSync(path.join(tmpdir(), "cfo-projdocs-"));
    t = await makeCompany(db, "PD");
    projectId = (await t.project("100000")).id;
  });
  afterAll(() => db.$disconnect());

  it("stores quotation, agreement and NDA with their labels; Word files accepted for projects", async () => {
    await uploadDocument(t.fm, "Project", projectId, pdf(), db, { category: "QUOTATION" });
    await uploadDocument(t.fm, "Project", projectId, docx(), db, { category: "AGREEMENT" });
    await uploadDocument(t.fm, "Project", projectId, oldDoc(), db, { category: "NDA" });
    await uploadDocument(t.fm, "Project", projectId, pdf("Scope notes.pdf"), db); // no label → Other
    const docs = await listDocuments(t.fm, "Project", projectId, db);
    expect(docs.map((d) => [d.fileName, d.category]).sort()).toEqual([
      ["Agreement.docx", "AGREEMENT"], ["NDA.doc", "NDA"], ["Quotation.pdf", "QUOTATION"], ["Scope notes.pdf", "OTHER"],
    ]);
    expect(docs.find((d) => d.fileName === "Agreement.docx")!.mimeType).toMatch(/wordprocessingml/);
    expect(docs[0].uploadedByName).toBe("Finance");
  });

  it("checks the file's content, not its name; Word files stay off expense bills", async () => {
    await expect(uploadDocument(t.fm, "Project", projectId, new File([Buffer.from("MZ\x90 not a pdf")], "Quotation.pdf"), db)).rejects.toThrow(/only PDF, Word, Excel/);
    await expect(uploadDocument(t.fm, "Project", projectId, new File([Buffer.from([0x50, 0x4b, 0x03, 0x04])], "virus.exe"), db)).rejects.toThrow(/only PDF, Word, Excel/);
    await expect(checkUpload("Expense", docx())).rejects.toThrow(/Only PDF, JPG/);
    await expect(checkUpload("Project", new File([Buffer.alloc(15 * 1024 * 1024 + 1, 0x25)], "huge.pdf"))).rejects.toThrow(/larger than 15 MB/);
    await expect(checkUpload("Project", new File([], "empty.pdf"))).rejects.toThrow(/Choose a file/);
  });

  it("the team can open them; accountants can view but not add or remove; other companies can't see them", async () => {
    const [q] = (await listDocuments(t.acc, "Project", projectId, db)).filter((d) => d.category === "QUOTATION");
    expect((await readDocument(t.acc, q.id, db))!.buffer.toString()).toBe("%PDF-1.7 quotation");
    await expect(uploadDocument(t.acc, "Project", projectId, pdf(), db)).rejects.toThrow();
    await expect(removeDocument(t.acc, q.id, db)).rejects.toThrow();
    const other = await makeCompany(db, "PD2");
    expect(await readDocument(other.founder, q.id, db)).toBeNull();
    await expect(listDocuments(other.founder, "Project", projectId, db)).rejects.toThrow(/Not found/);
  });

  it("removing hides the file but keeps it in the audit log", async () => {
    const before = await listDocuments(t.fm, "Project", projectId, db);
    const scope = before.find((d) => d.fileName === "Scope notes.pdf")!;
    await removeDocument(t.fm, scope.id, db);
    expect((await listDocuments(t.fm, "Project", projectId, db)).map((d) => d.id)).not.toContain(scope.id);
    expect(await readDocument(t.fm, scope.id, db)).toBeNull();
    await expect(removeDocument(t.fm, scope.id, db)).rejects.toThrow(/Not found/);
    const log = await db.auditLog.findMany({ where: { companyId: t.company.id, action: { in: ["document.upload", "document.remove"] } } });
    expect(log.filter((l) => l.action === "document.upload")).toHaveLength(4);
    expect(log.filter((l) => l.action === "document.remove")).toHaveLength(1);
    expect(await db.document.findUnique({ where: { id: scope.id } })).toMatchObject({ deletedById: t.fm.userId });
  });
});
