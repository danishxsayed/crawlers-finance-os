/**
 * Feature-by-feature checks against PostgreSQL for everything the earlier suites
 * didn't cover: clients, invoices (reject, cancel, credit notes, proforma, overdue,
 * email), payments (duplicates, credit, void), accounts & transactions, documents,
 * settings (signature, UPI, advances), month-end, every report, agents.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { d, makeCompany, n, TEST_URL } from "@/test/fixtures";
import { createClient, getClient, listClients, updateClient } from "@/modules/clients/client.service";
import {
  cancelInvoice, convertProforma, createCreditNote, deleteDraftInvoice, getInvoice, invoiceEmail, listInvoices, receivablesSummary,
  refreshOverdue, rejectInvoice, saveDraftInvoice, submitInvoice,
} from "@/modules/invoices/invoice.service";
import { allocateCredit, getPayment, listPayments, openInvoicesForClient, recordPayment, voidPayment } from "@/modules/payments/payment.service";
import {
  accountBalances, listTransactions, recordTransaction, refundableCredits, reverseTransaction, saveAccount, setAccountArchived, transferBetweenAccounts,
} from "@/modules/transactions/transaction.service";
import { readDocument, uploadDocument } from "@/modules/documents/document.service";
import { getCompanyProfile, removeSignature, saveSignature, updateCompanyProfile } from "@/modules/settings/settings.service";
import { closeChecklist, closePeriod, listPeriods } from "@/modules/periods/periods";
import { buildReport, REPORTS, visibleReports, type ReportKind } from "@/modules/reports/report.tables";
import { agentSummaries, listAgents, parseCommissionInput, saveAgent, setProjectCommission } from "@/modules/commissions/commission.service";
import { decideExpense, ensureExpenseCategories, saveDraftExpense, submitExpense } from "@/modules/expenses/expense.service";
import { renderInvoicePdf } from "@/lib/pdf/documents";

describe.skipIf(!TEST_URL)("features", () => {
  const db = new PrismaClient({ datasourceUrl: TEST_URL });
  let t: Awaited<ReturnType<typeof makeCompany>>;
  beforeAll(async () => {
    process.env.STORAGE_DIR = mkdtempSync(path.join(tmpdir(), "cfo-docs-"));
    t = await makeCompany(db, "F");
  });
  afterAll(() => db.$disconnect());

  // ---------------------------------------------------------------- clients
  describe("clients", () => {
    it("validates GST details in plain words", async () => {
      await expect(createClient(t.fm, { clientName: "X", clientType: "BUSINESS", gstTreatment: "UNREGISTERED", country: "IN" }, db)).rejects.toThrow();
      const err = await createClient(t.fm, { clientName: "Reg Co", clientType: "BUSINESS", gstTreatment: "REGISTERED", country: "IN", stateCode: "29" }, db).catch((e) => e);
      expect(err.fields.gstin).toMatch(/Registered clients need a GSTIN/);
      const mismatch = await createClient(t.fm, { clientName: "Reg Co", clientType: "BUSINESS", gstTreatment: "REGISTERED", country: "IN", stateCode: "27", gstin: "29ABCDE1234F1Z5" }, db).catch((e) => e);
      expect(mismatch.fields.gstin).toMatch(/doesn't match/);
      const foreign = await createClient(t.fm, { clientName: "US Inc", clientType: "INTERNATIONAL_BUSINESS", gstTreatment: "EXPORT_LUT", country: "us", stateCode: "29" }, db);
      expect([foreign.country, foreign.stateCode]).toEqual(["US", null]);
    });
    it("accountants can view but not add clients; search and edit work", async () => {
      await expect(createClient(t.acc, { clientName: "Nope", clientType: "BUSINESS", gstTreatment: "UNREGISTERED", country: "IN", stateCode: "29" }, db)).rejects.toThrow();
      expect((await listClients(t.acc, { q: "dani" }, db)).map((c) => c.clientName)).toContain("Danish");
      const c = await updateClient(t.fm, t.client.id, { clientName: "Danish", email: "DANISH@Example.com", clientType: "BUSINESS", gstTreatment: "UNREGISTERED", country: "IN", stateCode: "29" }, db);
      expect(c.email).toBe("danish@example.com");
    });
    it("client page totals: contract, invoiced, received, pending", async () => {
      const p = await t.project("50000");
      const inv = await t.invoice("50000", { projectId: p.id });
      await recordPayment(t.fm, { clientId: t.client.id, paymentDate: "2026-12-03", amountReceived: "20000", tdsAmount: "0", paymentMethod: "UPI", transactionRef: "C1" + t.sfx, financialAccountId: t.bank.id, allocations: [{ invoiceId: inv.id, amount: "20000" }] }, db);
      const g = (await getClient(t.fm, t.client.id, db))!;
      expect([n(g.summary.invoiced), n(g.summary.received), n(g.summary.pending)]).toEqual([50000, 20000, 30000]);
      expect(n(g.summary.contractValue)).toBeGreaterThanOrEqual(50000);
      expect(await getClient(t.fm, "nope", db)).toBeNull();
    });
  });

  // ---------------------------------------------------------------- invoices
  describe("invoices", () => {
    it("drafts can be deleted; rejected invoices go back to draft with the comment", async () => {
      const dr = await saveDraftInvoice(t.fm, { documentType: "TAX_INVOICE", clientId: t.client.id, invoiceDate: "2026-12-05", dueDate: "2026-12-20", lines: [{ description: "Design work", quantity: "1", unitPrice: "1000", gstRate: "18" }] }, undefined, db);
      await deleteDraftInvoice(t.fm, dr.id, db);
      expect(await db.invoice.findUnique({ where: { id: dr.id } })).toBeNull();
      const r = await saveDraftInvoice(t.fm, { documentType: "TAX_INVOICE", clientId: t.client.id, invoiceDate: "2026-12-05", dueDate: "2026-12-20", lines: [{ description: "Design work", quantity: "2", unitPrice: "1000", gstRate: "18" }] }, undefined, db);
      expect(n((await db.invoice.findUniqueOrThrow({ where: { id: r.id } })).totalAmount)).toBe(2360); // 2,000 + 18% (CGST+SGST)
      await submitInvoice(t.fm, r.id, db);
      await expect(rejectInvoice(t.founder, r.id, "", db)).rejects.toThrow();
      await rejectInvoice(t.founder, r.id, "Wrong rate", db);
      expect((await db.invoice.findUniqueOrThrow({ where: { id: r.id } })).status).toBe("DRAFT");
    });
    it("cancel only unpaid issued invoices; credit notes can't exceed the balance", async () => {
      const a = await t.invoice("10000", { gst: "18" });
      await expect(cancelInvoice(t.founder, a.id, "", db)).rejects.toThrow();
      await cancelInvoice(t.founder, a.id, "Raised by mistake", db);
      expect((await db.invoice.findUniqueOrThrow({ where: { id: a.id } })).status).toBe("CANCELLED");

      const b = await t.invoice("10000", { gst: "18" }); // 11,800
      await recordPayment(t.fm, { clientId: t.client.id, paymentDate: "2026-12-06", amountReceived: "5000", tdsAmount: "0", paymentMethod: "UPI", transactionRef: "B1" + t.sfx, financialAccountId: t.bank.id, allocations: [{ invoiceId: b.id, amount: "5000" }] }, db);
      await expect(cancelInvoice(t.founder, b.id, "x", db)).rejects.toThrow(/credit note/);
      await expect(createCreditNote(t.fm, b.id, { amount: "6000", reason: "Scope cut", date: "2026-12-07" }, db)).rejects.toThrow(/more than the unpaid balance/);
      await expect(createCreditNote(t.fm, b.id, { amount: "1000", reason: "Scope cut", date: "2026-12-01" }, db)).rejects.toThrow();
      const cn = await createCreditNote(t.fm, b.id, { amount: "1000", reason: "Scope cut", date: "2026-12-07" }, db);
      expect(cn.invoiceNumber).toMatch(/^CT\/CN\//);
      expect(n((await db.invoice.findUniqueOrThrow({ where: { id: b.id } })).balanceDue)).toBe(11800 - 5000 - 1180);
    });
    it("a proforma becomes a draft tax invoice; overdue invoices are flagged; lists and email", async () => {
      const pf = await t.invoice("8000", { type: "PROFORMA_INVOICE" });
      expect(pf.invoiceNumber).toMatch(/^CT\/PI\//);
      const conv = await convertProforma(t.fm, pf.id, db);
      const tax = await db.invoice.findUniqueOrThrow({ where: { id: conv.id } });
      expect([tax.documentType, tax.status]).toEqual(["TAX_INVOICE", "DRAFT"]);
      await expect(convertProforma(t.fm, tax.id, db)).rejects.toThrow();

      const late = await t.invoice("3000", { date: "2026-11-01", due: "2026-11-15" });
      await refreshOverdue(t.company.id, d("2026-12-27"), db);
      expect((await db.invoice.findUniqueOrThrow({ where: { id: late.id } })).status).toBe("OVERDUE");
      expect((await listInvoices(t.fm, { filter: "overdue" }, db)).map((i) => i.id)).toContain(late.id);
      expect((await listInvoices(t.fm, { filter: "proforma" }, db)).map((i) => i.id)).toContain(pf.id);
      expect((await listInvoices(t.fm, { filter: "draft" }, db)).map((i) => i.id)).toContain(tax.id);
      const sum = await receivablesSummary(t.fm, d("2026-12-27"), db);
      expect(n(sum.overdue)).toBeGreaterThanOrEqual(3000);
      expect(n(sum.buckets["31_60"])).toBeGreaterThanOrEqual(3000); // 42 days late
      expect((await getInvoice(t.fm, late.id, db))?.invoice.id).toBe(late.id);

      const mail = invoiceEmail({ ...late, totalAmount: late.totalAmount, balanceDue: late.balanceDue }, "Danish", { legalName: "Crawlers Technologies Pvt Ltd", phone: "+91 9738738578" }, "Account No: 1234");
      expect(mail.subject).toBe(`Tax Invoice ${late.invoiceNumber} – Crawlers Technologies`);
      expect(mail.body).toMatch(/Dear Danish/);
      expect(mail.body).toMatch(/Account No: 1234/);
      expect(mail.body).toMatch(/Form 16A/);
    });
  });

  // ---------------------------------------------------------------- payments
  describe("payments", () => {
    it("blocks a duplicate UTR on the same account and over-allocation", async () => {
      const inv = await t.invoice("4000");
      const ok = { clientId: t.client.id, paymentDate: "2026-12-08", amountReceived: "1000", tdsAmount: "0", paymentMethod: "BANK_TRANSFER", transactionRef: "DUP" + t.sfx, financialAccountId: t.bank.id, allocations: [{ invoiceId: inv.id, amount: "1000" }] };
      await recordPayment(t.fm, ok, db);
      await expect(recordPayment(t.fm, ok, db)).rejects.toThrow(/already|duplicate|UTR/i);
      await expect(recordPayment(t.fm, { ...ok, transactionRef: "DUP2" + t.sfx, allocations: [{ invoiceId: inv.id, amount: "5000" }] }, db)).rejects.toThrow();
      expect((await openInvoicesForClient(t.fm, t.client.id, db)).some((i) => i.id === inv.id)).toBe(true);
    });
    it("unapplied money stays as credit and can be applied later; void re-opens the invoice", async () => {
      const inv = await t.invoice("2000");
      const p = await recordPayment(t.fm, { clientId: t.client.id, paymentDate: "2026-12-09", amountReceived: "2500", tdsAmount: "0", paymentMethod: "CASH", financialAccountId: t.cash.id, allocations: [] }, db);
      expect(n((await getPayment(t.fm, p.id, db))?.payment.unallocatedAmount)).toBe(2500);
      await allocateCredit(t.fm, p.id, [{ invoiceId: inv.id, amount: "2000" }], db);
      expect((await db.invoice.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe("PAID");
      expect(n((await db.payment.findUniqueOrThrow({ where: { id: p.id } })).unallocatedAmount)).toBe(500);
      expect((await refundableCredits(t.fm, db)).some((c) => c.id === p.id)).toBe(true);
      await expect(voidPayment(t.fm, p.id, "oops", db)).rejects.toThrow(); // founder only
      await voidPayment(t.founder, p.id, "Entered twice", db);
      expect((await db.invoice.findUniqueOrThrow({ where: { id: inv.id } })).status).not.toBe("PAID");
      expect((await listPayments(t.fm, { clientId: t.client.id }, db)).rows.length).toBeGreaterThan(0);
    });
  });

  // ---------------------------------------------------------------- accounts & transactions
  describe("accounts and transactions", () => {
    it("account rules: no full account numbers, unique names, can't archive with a balance", async () => {
      await expect(saveAccount(t.founder, { accountName: "HDFC", accountType: "CURRENT", openingBalance: "0", openingDate: "2026-04-01", notes: "A/c 922020027977326" }, undefined, db)).rejects.toThrow(/account numbers/);
      await expect(saveAccount(t.founder, { accountName: "Bank", accountType: "CURRENT", openingBalance: "0", openingDate: "2026-04-01" }, undefined, db)).rejects.toThrow();
      await expect(saveAccount(t.fm, { accountName: "Petty", accountType: "CASH", openingBalance: "0", openingDate: "2026-04-01" }, undefined, db)).rejects.toThrow(); // founder only
      await expect(setAccountArchived(t.founder, t.bank.id, true, db)).rejects.toThrow(/balance/);
    });
    it("transfers move money without changing the total; reversals undo an entry", async () => {
      const before = await accountBalances(t.company.id, d("2030-12-31"), db);
      const total = (rows: typeof before) => rows.reduce((a, r) => a + n(r.balance), 0);
      await transferBetweenAccounts(t.fm, { fromAccountId: t.bank.id, toAccountId: t.cash.id, transactionDate: "2026-12-10", amount: "3000" }, db);
      const after = await accountBalances(t.company.id, d("2030-12-31"), db);
      expect(total(after)).toBe(total(before));
      expect(n(after.find((a) => a.id === t.cash.id)!.balance) - n(before.find((a) => a.id === t.cash.id)!.balance)).toBe(3000);

      const charge = await recordTransaction(t.fm, { transactionType: "OTHER_EXPENSE", financialAccountId: t.bank.id, transactionDate: "2026-12-11", amount: "118", description: "Bank charges" }, db);
      await expect(reverseTransaction(t.fm, charge.id, "wrong", db)).rejects.toThrow(); // founder only
      await expect(reverseTransaction(t.founder, charge.id, "", db)).rejects.toThrow();
      await reverseTransaction(t.founder, charge.id, "Bank refunded it", db);
      await expect(reverseTransaction(t.founder, charge.id, "again", db)).rejects.toThrow(/Already reversed/);
      expect(total(await accountBalances(t.company.id, d("2030-12-31"), db))).toBe(total(after));
    });
    it("founder withdrawals are hidden from accountants; refunds need a client", async () => {
      await expect(recordTransaction(t.acc, { transactionType: "FOUNDER_WITHDRAWAL", financialAccountId: t.bank.id, transactionDate: "2026-12-12", amount: "1000", description: "Drawings" }, db)).rejects.toThrow(/founder withdrawals/);
      const w = await recordTransaction(t.founder, { transactionType: "FOUNDER_WITHDRAWAL", financialAccountId: t.bank.id, transactionDate: "2026-12-12", amount: "1000", description: "Drawings" }, db);
      expect((await listTransactions(t.acc, {}, db)).rows.some((r) => r.id === w.id)).toBe(false);
      expect((await listTransactions(t.founder, {}, db)).rows.some((r) => r.id === w.id)).toBe(true);
      await expect(recordTransaction(t.fm, { transactionType: "REFUND", financialAccountId: t.bank.id, transactionDate: "2026-12-12", amount: "100", description: "Refund to client" }, db)).rejects.toThrow(/client/);
      await expect(recordTransaction(t.fm, { transactionType: "OTHER_INCOME", financialAccountId: t.bank.id, transactionDate: "2026-03-01", amount: "100", description: "before opening" }, db)).rejects.toThrow(/starts on/);
    });
  });

  // ---------------------------------------------------------------- documents
  describe("bills and attachments", () => {
    it("accepts PDF/PNG/JPG by content, refuses other files and other companies", async () => {
      await ensureExpenseCategories(t.company.id, db);
      const cat = await db.expenseCategory.findFirstOrThrow({ where: { companyId: t.company.id, name: "Office Expenses" } });
      const ex = await saveDraftExpense(t.fm, { expenseDate: "2026-12-12", categoryId: cat.id, description: "Chairs", amount: "5000", costTo: "OVERHEAD" }, undefined, db);
      const pdf = new File([Buffer.from("%PDF-1.4 test")], "bill.pdf");
      const doc = await uploadDocument(t.fm, "Expense", ex.id, pdf, db);
      expect(doc.mimeType).toBe("application/pdf");
      expect((await readDocument(t.acc, doc.id, db))?.buffer.toString()).toBe("%PDF-1.4 test");
      await expect(uploadDocument(t.fm, "Expense", ex.id, new File([Buffer.from("MZ executable")], "bill.pdf"), db)).rejects.toThrow(/Only PDF/);
      await expect(uploadDocument(t.fm, "Expense", ex.id, new File([], "empty.pdf"), db)).rejects.toThrow(/Choose a file/);
      const other = await makeCompany(db, "O");
      expect(await readDocument(other.founder, doc.id, db)).toBeNull();
      await expect(uploadDocument(other.fm, "Expense", ex.id, pdf, db)).rejects.toThrow(/Not found/);
    });
  });

  // ---------------------------------------------------------------- settings
  describe("settings", () => {
    it("saves company details, UPI ID and the advance policy; refuses a bad UPI ID", async () => {
      const { company, settings } = await getCompanyProfile(t.company.id, db);
      const base = {
        name: company.name, legalName: "Crawlers Technologies Pvt Ltd", gstin: "29AAKCC3146J1ZE", stateCode: "29", address: "Patel Arcade, Hubballi 580030",
        phone: "+91 9738738578", email: "accounts@crawlerstechnologies.com", defaultSacCode: "998314", defaultGstRate: "18", defaultPaymentTermsDays: "15",
        bankDetails: "Account No: 922020027977326\nIFSC Code: UTIB0002869", expenseApprovalThreshold: "10000", nonRefundableAdvance: "0",
      };
      await expect(updateCompanyProfile(t.founder, { ...base, upiId: "not a upi" }, db)).rejects.toThrow();
      await updateCompanyProfile(t.founder, { ...base, upiId: "MAB.037244028690173@AXISBANK" }, db);
      const after = await getCompanyProfile(t.company.id, db);
      expect([after.company.phone, after.settings.upiId, after.settings.nonRefundableAdvance]).toEqual(["+91 9738738578", "MAB.037244028690173@AXISBANK", false]);
      expect(settings.nonRefundableAdvance).toBe(true); // default
      await expect(updateCompanyProfile(t.acc, base, db)).rejects.toThrow();
    });
    it("signature: PNG/JPG under 1 MB, can be removed", async () => {
      const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
      await expect(saveSignature(t.founder, { bytes: Buffer.alloc(1024 * 1024 + 1, 1) }, true, db)).rejects.toThrow(/1 MB/);
      await expect(saveSignature(t.founder, null, true, db)).rejects.toThrow(/Upload a signature/);
      await saveSignature(t.founder, { bytes: png }, false, db);
      expect((await db.companySettings.findUniqueOrThrow({ where: { companyId: t.company.id } })).signatureMime).toBe("image/png");
      await removeSignature(t.founder, db);
      expect((await db.companySettings.findUniqueOrThrow({ where: { companyId: t.company.id } })).signatureImage).toBeNull();
    });
    it("invoice PDF: company details, bank box and a UPI QR for the balance", async () => {
      const company = { legalName: "Crawlers Technologies Pvt Ltd", address: "Patel Arcade, Hubballi", gstin: "29AAKCC3146J1ZE", stateCode: "29", phone: "+91 9738738578", email: "accounts@crawlerstechnologies.com", bankDetails: "Account No: 922020027977326", upiId: "MAB.037244028690173@AXISBANK" };
      const base = { title: "TAX INVOICE", number: "CT/INV/2026-27/0001", status: "ISSUED", documentType: "TAX_INVOICE", invoiceDate: d("2026-12-01"), taxType: "NONE" as const, client: { clientName: "Danish", country: "IN", stateCode: "29" },
        lines: [{ description: "Work", quantity: "1", unitPrice: "1000", discountAmount: "0", taxableAmount: "1000", gstRate: "0", totalAmount: "1000" }],
        totals: { subtotal: "1000", discountAmount: "0", taxableAmount: "1000", cgstAmount: "0", sgstAmount: "0", igstAmount: "0", taxAmount: "0", totalAmount: "1000", amountPaid: "0", amountCredited: "0", balanceDue: "1000" } };
      const images = (b: Buffer) => (b.toString("latin1").match(/\/Subtype \/Image/g) ?? []).length;
      const pages = (b: Buffer) => (b.toString("latin1").match(/\/Type \/Page[^s]/g) ?? []).length;
      const withQr = await renderInvoicePdf({ ...base, company });
      const noUpi = await renderInvoicePdf({ ...base, company: { ...company, upiId: null } });
      const paid = await renderInvoicePdf({ ...base, company, totals: { ...base.totals, amountPaid: "1000", balanceDue: "0" } });
      expect(images(withQr)).toBeGreaterThan(images(noUpi)); // the QR
      expect(images(paid)).toBe(images(noUpi)); // nothing left to pay → no QR
      expect([pages(withQr), pages(paid)]).toEqual([1, 1]);
    });
  });

  // ---------------------------------------------------------------- month-end + reports
  describe("month-end and reports", () => {
    it("close checklist blocks on drafts; months listed from first activity", async () => {
      const draft = await saveDraftInvoice(t.fm, { documentType: "TAX_INVOICE", clientId: t.client.id, invoiceDate: "2026-11-20", dueDate: "2026-12-20", lines: [{ description: "Design work", quantity: "1", unitPrice: "100", gstRate: "0" }] }, undefined, db);
      const list = await closeChecklist(t.company.id, d("2026-11-01"), db);
      expect(list.find((c) => c.key === "draftInvoices")!.count).toBeGreaterThan(0);
      await expect(closePeriod(t.founder, "2026-11", new Date("2026-12-27T00:00:00Z"), db)).rejects.toThrow(/Sort these out/);
      await deleteDraftInvoice(t.fm, draft.id, db);
      const months = await listPeriods(t.company.id, new Date("2026-12-27T00:00:00Z"), db);
      expect(months[0].isCurrent).toBe(true);
      expect(months.some((m) => m.month.toISOString().startsWith("2026-11"))).toBe(true);
    });
    it("every report builds; accountants see only theirs", async () => {
      const range = { from: d("2026-04-01"), to: d("2027-03-31") };
      for (const k of Object.keys(REPORTS) as ReportKind[]) {
        const tbl = await buildReport(t.founder, k, range, "FY 2026-27", db);
        expect(tbl.columns.length).toBeGreaterThan(1);
        for (const r of tbl.rows) expect(r.length).toBe(tbl.columns.length);
      }
      expect(visibleReports(t.acc)).not.toContain("profitability");
      await expect(buildReport(t.acc, "monthly", range, "", db)).rejects.toThrow();
    });
  });

  // ---------------------------------------------------------------- agents
  describe("agents", () => {
    it("agent names are unique, PAN is checked, totals roll up per agent", async () => {
      const a = await saveAgent(t.fm, { name: "Farhan", pan: "abcde1234f" }, undefined, db);
      expect(a.pan).toBe("ABCDE1234F");
      await expect(saveAgent(t.fm, { name: "farhan" }, undefined, db)).rejects.toThrow(/already exists/);
      await expect(saveAgent(t.fm, { name: "Bad PAN", pan: "1234" }, undefined, db)).rejects.toThrow();
      await expect(saveAgent(t.acc, { name: "Acc" }, undefined, db)).rejects.toThrow();
      const p = await t.project("13000");
      await setProjectCommission(t.fm, p.id, parseCommissionInput({ commissionEnabled: "1", agentId: a.id, commissionMode: "PERCENT", commissionValue: "30" }), db);
      const s = (await agentSummaries(t.fm, db)).find((x) => x.id === a.id)!;
      expect(n(s.totals.commission)).toBe(3000);
      expect((await listAgents(t.fm, db)).map((x) => x.name)).toContain("Farhan");
      await setProjectCommission(t.fm, p.id, parseCommissionInput({ commissionEnabled: "0" }), db);
      expect(await db.projectCommission.findUnique({ where: { projectId: p.id } })).toBeNull();
    });
  });

  // ---------------------------------------------------------------- expenses approval threshold
  it("expenses at or above the threshold need the founder", async () => {
    await ensureExpenseCategories(t.company.id, db);
    const cat = await db.expenseCategory.findFirstOrThrow({ where: { companyId: t.company.id, name: "Office Expenses" } });
    const big = await saveDraftExpense(t.fm, { expenseDate: "2026-12-13", categoryId: cat.id, description: "Laptop", amount: "50000", taxAmount: "9000", costTo: "OVERHEAD" }, undefined, db);
    await submitExpense(t.acc, big.id, db).catch(() => submitExpense(t.fm, big.id, db));
    await expect(decideExpense(t.fm, big.id, true, "", db)).rejects.toThrow();
    await decideExpense(t.founder, big.id, true, "", db);
    expect((await db.expense.findUniqueOrThrow({ where: { id: big.id } })).approvalStatus).toBe("APPROVED");
  });
});
