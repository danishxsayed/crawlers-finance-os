/**
 * Phase 3 against PostgreSQL: invoice approval & numbering, GST, milestone
 * double-billing guard, proforma, credit notes, payments with TDS,
 * allocation, customer credit, void, cancellation, overdue, receivables.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { createClient } from "@/modules/clients/client.service";
import { activateProject, createProject, getProjectSummary } from "@/modules/projects/project.service";
import {
  approveAndIssueInvoice, cancelInvoice, convertProforma, createCreditNote, deleteDraftInvoice, getInvoice, receivablesSummary,
  rejectInvoice, saveDraftInvoice, submitInvoice,
} from "@/modules/invoices/invoice.service";
import { allocateCredit, recordPayment, voidPayment } from "@/modules/payments/payment.service";
import { ensureDefaultAccounts, updateCompanyProfile } from "@/modules/settings/settings.service";
import { getDashboardKpis } from "@/modules/reports/dashboard.service";

const url = process.env.TEST_DATABASE_URL;
const sfx = Math.random().toString(36).slice(2, 7);

describe.skipIf(!url)("invoices & payments", () => {
  const db = new PrismaClient({ datasourceUrl: url });
  let founder = { userId: "", role: "FOUNDER" as const, companyId: "" };
  let fm = { userId: "", role: "FINANCE_MANAGER" as const, companyId: "" };
  let acc = { userId: "", role: "ACCOUNTANT" as const, companyId: "" };
  let localClient = "", otherStateClient = "", projectId = "", accountId = "";
  let ms: { id: string; milestoneName: string }[] = [];

  const line = (o: Record<string, string> = {}) => ({ description: "App development", sacCode: "998314", quantity: "1", unitPrice: "100000", discountAmount: "", gstRate: "18", milestoneId: "", ...o });
  const draft = (o: Record<string, unknown> = {}) => ({ documentType: "TAX_INVOICE", clientId: localClient, projectId: "", invoiceDate: "2026-11-01", dueDate: "2027-01-31", lines: [line()], ...o });
  const issue = async (o: Record<string, unknown> = {}) => {
    const inv = await saveDraftInvoice(acc, draft(o), undefined, db);
    await submitInvoice(acc, inv.id, db);
    await approveAndIssueInvoice(fm, inv.id, db, new Date("2026-11-02T10:00:00Z"));
    return (await db.invoice.findUniqueOrThrow({ where: { id: inv.id } }));
  };

  beforeAll(async () => {
    const company = await db.company.create({ data: { name: "Crawlers " + sfx, legalName: "Crawlers Technologies Pvt. Ltd.", gstin: "29AAACC1234F1Z5", stateCode: "29" } });
    const mk = async (n: string, role: "FOUNDER" | "FINANCE_MANAGER" | "ACCOUNTANT") => {
      const u = await db.user.create({ data: { name: n, email: `${n}-${sfx}@x.in` } });
      await db.companyUser.create({ data: { companyId: company.id, userId: u.id, role } });
      return { userId: u.id, role, companyId: company.id };
    };
    founder = (await mk("f", "FOUNDER")) as typeof founder;
    fm = (await mk("m", "FINANCE_MANAGER")) as typeof fm;
    acc = (await mk("a", "ACCOUNTANT")) as typeof acc;
    localClient = (await createClient(fm, { clientName: "Niksheep", clientType: "BUSINESS", gstTreatment: "REGISTERED", country: "IN", stateCode: "29", gstin: "29ABCDE1234F1Z5" }, db)).id;
    otherStateClient = (await createClient(fm, { clientName: "Pune Co", clientType: "BUSINESS", gstTreatment: "UNREGISTERED", country: "IN", stateCode: "27" }, db)).id;
    const p = await createProject(fm, {
      clientId: localClient, projectCode: "P-" + sfx, projectName: "App", projectType: "MOBILE_APP_DEVELOPMENT", billingType: "MILESTONE",
      contractValue: "700000", startDate: "2026-10-01",
      milestones: [
        { milestoneName: "Advance", amount: "200000", isBillingOnly: true },
        { milestoneName: "Design", amount: "150000" },
        { milestoneName: "Development", amount: "200000" },
        { milestoneName: "Final", amount: "150000", isFinal: true },
      ],
    }, db);
    await activateProject(founder, p.id, db);
    projectId = p.id;
    ms = await db.projectMilestone.findMany({ where: { projectId }, orderBy: { sequence: "asc" } });
    await ensureDefaultAccounts(company.id, db);
    accountId = (await db.financialAccount.findFirstOrThrow({ where: { companyId: company.id, accountType: "CURRENT" } })).id;
  });
  afterAll(() => db.$disconnect());

  it("company settings are founder-only and validated", async () => {
    const base = { name: "Crawlers", legalName: "Crawlers Technologies Pvt. Ltd.", stateCode: "29", gstin: "29AAACC1234F1Z5", defaultSacCode: "998314", defaultGstRate: "18", defaultPaymentTermsDays: "15", expenseApprovalThreshold: "10000", bankDetails: "HDFC Bank, Hubballi\nA/c 50200012345678 · IFSC HDFC0001234", invoiceTerms: "Payment due within 15 days.\nInterest at 18% p.a. on late payments.", address: "2nd Floor, Example Complex, Hubballi, Karnataka 580020", pan: "AAACC1234F", email: "accounts@crawlerstechnologies.com", phone: "9738738578", website: "www.crawlerstechnologies.com" };
    await expect(updateCompanyProfile(fm, base, db)).rejects.toThrow(/Permission/);
    await expect(updateCompanyProfile(founder, { ...base, gstin: "27AAACC1234F1Z5" }, db)).rejects.toThrow(/doesn't match/);
    await updateCompanyProfile(founder, base, db);
  });

  it("GST: Karnataka client gets CGST+SGST, Maharashtra gets IGST", async () => {
    const a = await saveDraftInvoice(acc, draft(), undefined, db);
    expect([a.taxType, a.cgstAmount.toString(), a.sgstAmount.toString(), a.totalAmount.toString()]).toEqual(["INTRA_STATE", "9000", "9000", "118000"]);
    const b = await saveDraftInvoice(acc, draft({ clientId: otherStateClient }), undefined, db);
    expect([b.taxType, b.igstAmount.toString(), b.placeOfSupply]).toEqual(["INTER_STATE", "18000", "27"]);
    await deleteDraftInvoice(acc, b.id, db);
    await deleteDraftInvoice(acc, a.id, db);
  });

  it("approval: accountant submits; creator can't self-approve unless founder; number given at issue", async () => {
    const inv = await saveDraftInvoice(fm, draft(), undefined, db);
    expect(inv.invoiceNumber).toBeNull();
    await expect(approveAndIssueInvoice(founder, inv.id, db)).rejects.toThrow(/Submit/);
    await submitInvoice(fm, inv.id, db);
    await expect(approveAndIssueInvoice(acc, inv.id, db)).rejects.toThrow(/Permission/);
    await expect(approveAndIssueInvoice(fm, inv.id, db)).rejects.toThrow(/own|created/);
    await rejectInvoice(founder, inv.id, "Fix the description", db);
    expect((await db.invoice.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe("DRAFT");
    await submitInvoice(fm, inv.id, db);
    const n = await approveAndIssueInvoice(founder, inv.id, db, new Date("2026-11-02T10:00:00Z"));
    expect(n).toBe("CT/INV/2026-27/0001");
    await expect(saveDraftInvoice(fm, draft(), inv.id, db)).rejects.toThrow(/Only drafts/);
    await expect(deleteDraftInvoice(fm, inv.id, db)).rejects.toThrow(/unnumbered/);
    await cancelInvoice(founder, inv.id, "Raised by mistake", db);
    const again = await issue();
    expect(again.invoiceNumber).toBe("CT/INV/2026-27/0002"); // cancelled number is never reused
  });

  it("a milestone can be billed only once; advance invoice has its own series", async () => {
    const adv = await issue({ documentType: "ADVANCE_INVOICE", projectId, lines: [line({ description: "Advance", unitPrice: "200000", milestoneId: ms[0].id })] });
    expect(adv.invoiceNumber).toBe("CT/ADV/2026-27/0001");
    await expect(saveDraftInvoice(acc, draft({ projectId, lines: [line({ milestoneId: ms[0].id })] }), undefined, db)).rejects.toThrow(/already fully billed/);
    // proforma may reference it (it's only a quote)
    const pf = await issue({ documentType: "PROFORMA_INVOICE", projectId, lines: [line({ milestoneId: ms[1].id, unitPrice: "150000" })] });
    expect([pf.invoiceNumber, pf.taxAmount.toString(), pf.balanceDue.toString()]).toEqual(["CT/PI/2026-27/0001", "0", "0"]);
    const conv = await convertProforma(acc, pf.id, db);
    expect([conv.documentType, conv.status, conv.taxAmount.toString()]).toEqual(["TAX_INVOICE", "DRAFT", "27000"]);
    await deleteDraftInvoice(acc, conv.id, db);
  });

  it("payment with TDS settles the invoice; duplicate UTR refused; summary updates", async () => {
    const inv = await db.invoice.findFirstOrThrow({ where: { invoiceNumber: "CT/ADV/2026-27/0001", companyId: fm.companyId } }); // 2,36,000
    const p = await recordPayment(acc, {
      clientId: localClient, paymentDate: "2026-11-05", amountReceived: "231280", tdsAmount: "4720", paymentMethod: "BANK_TRANSFER",
      transactionRef: "UTR123", financialAccountId: accountId, allocations: [{ invoiceId: inv.id, amount: "236000" }],
    }, db);
    expect(p.receiptNumber).toBe("CT/RCPT/2026-27/0001");
    const after = await db.invoice.findUniqueOrThrow({ where: { id: inv.id } });
    expect([after.status, after.balanceDue.toString(), after.amountPaid.toString()]).toEqual(["PAID", "0", "236000"]);
    await expect(recordPayment(acc, {
      clientId: localClient, paymentDate: "2026-11-05", amountReceived: "100", paymentMethod: "BANK_TRANSFER", transactionRef: "UTR123", financialAccountId: accountId,
    }, db)).rejects.toThrow(/already recorded/);
    const tx = await db.transaction.findFirstOrThrow({ where: { paymentId: p.id } });
    expect([tx.direction, tx.amount.toString()]).toEqual(["IN", "231280"]); // bank gets the net amount
    const s = await getProjectSummary(fm, projectId, db);
    expect([s.invoiced.toNumber(), s.received.toNumber(), s.advanceHeld.toNumber()]).toEqual([236000, 236000, 236000]);
  });

  it("partial payments, over-allocation guard, customer credit used later", async () => {
    const inv = await issue({ lines: [line({ unitPrice: "500000", gstRate: "0" })] }); // ₹5,00,000 no GST for easy maths
    await expect(recordPayment(acc, {
      clientId: localClient, paymentDate: "2026-11-06", amountReceived: "100000", paymentMethod: "UPI", transactionRef: "UPI-1", financialAccountId: accountId,
      allocations: [{ invoiceId: inv.id, amount: "150000" }],
    }, db)).rejects.toThrow(/available/);
    await recordPayment(acc, { clientId: localClient, paymentDate: "2026-11-06", amountReceived: "200000", paymentMethod: "UPI", transactionRef: "UPI-2", financialAccountId: accountId, allocations: [{ invoiceId: inv.id, amount: "200000" }] }, db);
    await recordPayment(acc, { clientId: localClient, paymentDate: "2026-11-07", amountReceived: "150000", paymentMethod: "UPI", transactionRef: "UPI-3", financialAccountId: accountId, allocations: [{ invoiceId: inv.id, amount: "150000" }] }, db);
    let x = await db.invoice.findUniqueOrThrow({ where: { id: inv.id } });
    expect([x.status, x.balanceDue.toString()]).toEqual(["PARTIALLY_PAID", "150000"]); // PRD §8.3 example
    // client sends 2L: 1.5L clears it, 50k stays as credit
    const extra = await recordPayment(acc, { clientId: localClient, paymentDate: "2026-11-08", amountReceived: "200000", paymentMethod: "UPI", transactionRef: "UPI-4", financialAccountId: accountId, allocations: [{ invoiceId: inv.id, amount: "150000" }] }, db);
    expect(extra.unallocatedAmount.toString()).toBe("50000");
    x = await db.invoice.findUniqueOrThrow({ where: { id: inv.id } });
    expect(x.status).toBe("PAID");
    const next = await issue({ lines: [line({ unitPrice: "30000", gstRate: "0" })] });
    await allocateCredit(acc, extra.id, [{ invoiceId: next.id, amount: "30000" }], db);
    expect((await db.payment.findUniqueOrThrow({ where: { id: extra.id } })).unallocatedAmount.toString()).toBe("20000");
    expect((await db.invoice.findUniqueOrThrow({ where: { id: next.id } })).status).toBe("PAID");
  });

  it("credit note reduces the balance (never more than unpaid); invoice with money can't be cancelled", async () => {
    const inv = await issue({ lines: [line({ unitPrice: "100000" })] }); // 1,18,000
    await recordPayment(acc, { clientId: localClient, paymentDate: "2026-11-09", amountReceived: "50000", paymentMethod: "UPI", transactionRef: "UPI-5", financialAccountId: accountId, allocations: [{ invoiceId: inv.id, amount: "50000" }] }, db);
    await expect(cancelInvoice(founder, inv.id, "x", db)).rejects.toThrow(/payments/);
    await expect(createCreditNote(acc, inv.id, { amount: "10000", reason: "Discount", date: "2026-11-10" }, db)).rejects.toThrow(/Permission/);
    await expect(createCreditNote(fm, inv.id, { amount: "60000", reason: "Too much", date: "2026-11-10" }, db)).rejects.toThrow(/more than the unpaid/);
    const cn = await createCreditNote(fm, inv.id, { amount: "10000", reason: "Agreed discount", date: "2026-11-10" }, db);
    expect([cn.invoiceNumber, cn.totalAmount.toString(), cn.cgstAmount.toString()]).toEqual(["CT/CN/2026-27/0001", "11800", "900"]);
    const x = await db.invoice.findUniqueOrThrow({ where: { id: inv.id } });
    expect([x.amountCredited.toString(), x.balanceDue.toString(), x.status]).toEqual(["11800", "56200", "PARTIALLY_PAID"]);
  });

  it("void payment (founder): reverses bank entry, invoice re-opens, UTR can be reused", async () => {
    const inv = await issue({ lines: [line({ unitPrice: "10000", gstRate: "0" })] });
    const p = await recordPayment(acc, { clientId: localClient, paymentDate: "2026-11-11", amountReceived: "10000", paymentMethod: "BANK_TRANSFER", transactionRef: "UTR-V", financialAccountId: accountId, allocations: [{ invoiceId: inv.id, amount: "10000" }] }, db);
    await expect(voidPayment(fm, p.id, "wrong client", db)).rejects.toThrow(/Permission/);
    await voidPayment(founder, p.id, "Entered twice", db);
    expect((await db.invoice.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe("ISSUED");
    const net = await db.transaction.findMany({ where: { paymentId: p.id } });
    expect(net.map((t) => t.direction).sort()).toEqual(["IN", "OUT"]);
    await recordPayment(acc, { clientId: localClient, paymentDate: "2026-11-11", amountReceived: "10000", paymentMethod: "BANK_TRANSFER", transactionRef: "UTR-V", financialAccountId: accountId, allocations: [{ invoiceId: inv.id, amount: "10000" }] }, db);
    expect((await db.invoice.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe("PAID");
  });

  it("overdue + aging + dashboard pending", async () => {
    const late = await issue({ invoiceDate: "2026-09-01", dueDate: "2026-09-15", lines: [line({ unitPrice: "20000", gstRate: "0" })] });
    const r = await receivablesSummary(fm, new Date("2026-11-26T00:00:00Z"), db);
    expect((await db.invoice.findUniqueOrThrow({ where: { id: late.id } })).status).toBe("OVERDUE");
    expect(r.buckets["61_90"].toNumber()).toBe(20000);
    const { invoice, daysOverdue } = (await getInvoice(fm, late.id, db))!;
    expect(invoice.status).toBe("OVERDUE");
    expect(daysOverdue).toBeGreaterThan(60);
    const k = await getDashboardKpis(fm.companyId, { from: new Date("2026-04-01"), to: new Date("2027-03-31") }, db);
    expect(k.pendingPayments.toNumber()).toBe(r.total.toNumber());
    expect(k.moneyReceived.gt(0)).toBe(true);
  });
});

describe.skipIf(!url)("PDF documents", () => {
  const db = new PrismaClient({ datasourceUrl: url });
  afterAll(() => db.$disconnect());
  it("renders invoice, credit note and receipt PDFs", async () => {
    const { invoicePdf, receiptPdf } = await import("@/modules/invoices/invoice.pdf");
    const { writeFileSync, mkdirSync } = await import("node:fs");
    const inv = await db.invoice.findFirstOrThrow({ where: { invoiceNumber: "CT/ADV/2026-27/0001" }, orderBy: { createdAt: "desc" }, include: { company: { include: { members: true } } } });
    const ctx = { userId: inv.company.members[0].userId, role: "FOUNDER" as const, companyId: inv.companyId };
    const a = (await invoicePdf(ctx, inv.id, db))!;
    expect(a.buffer.subarray(0, 4).toString()).toBe("%PDF");
    expect(a.filename).toBe("CT-ADV-2026-27-0001.pdf");
    const cn = await db.invoice.findFirstOrThrow({ where: { documentType: "CREDIT_NOTE", companyId: inv.companyId } });
    const b = (await invoicePdf(ctx, cn.id, db))!;
    const pay = await db.payment.findFirstOrThrow({ where: { companyId: inv.companyId, tdsAmount: { gt: 0 } } });
    const c = (await receiptPdf(ctx, pay.id, db))!;
    const partial = await db.invoice.findFirstOrThrow({ where: { companyId: inv.companyId, status: "PARTIALLY_PAID" } });
    const d = (await invoicePdf(ctx, partial.id, db))!;
    if (process.env.PDF_OUT) {
      mkdirSync(process.env.PDF_OUT, { recursive: true });
      for (const [n, x] of [["invoice", a], ["credit-note", b], ["receipt", c], ["partial", d]] as const) writeFileSync(`${process.env.PDF_OUT}/${n}.pdf`, x.buffer);
    }
  });
});
