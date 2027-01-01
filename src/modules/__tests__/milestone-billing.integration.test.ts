/**
 * Billing a milestone in parts.
 *
 * FAPPL-style project: ₹5,50,000 in four 25% milestones (₹1,37,500 each), GST 18%.
 * The client pays the design milestone in parts: ₹55,000 first, the rest later.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { makeCompany, n, TEST_URL } from "@/test/fixtures";
import { saveDraftInvoice } from "@/modules/invoices/invoice.service";
import { recordPayment } from "@/modules/payments/payment.service";
import { milestoneBilling } from "@/lib/financial/milestone-billing";

describe.skipIf(!TEST_URL)("milestones billed in parts", () => {
  const db = new PrismaClient({ datasourceUrl: TEST_URL });
  let t: Awaited<ReturnType<typeof makeCompany>>;
  let p: Awaited<ReturnType<Awaited<ReturnType<typeof makeCompany>>["project"]>>;
  let ref = 0;
  const pay = (invoiceId: string, gross: string) =>
    recordPayment(t.fm, {
      clientId: t.client.id, paymentDate: "2026-12-20", amountReceived: gross, tdsAmount: "0", paymentMethod: "UPI",
      transactionRef: `MB${t.sfx}${++ref}`, financialAccountId: t.bank.id, allocations: [{ invoiceId, amount: gross }],
    }, db);
  const state = async (milestoneId: string) => {
    const m = await db.projectMilestone.findUniqueOrThrow({
      where: { id: milestoneId },
      include: { invoiceItems: { select: { taxableAmount: true, invoice: { select: { id: true, invoiceNumber: true, status: true, documentType: true, totalAmount: true, amountPaid: true, amountCredited: true } } } } },
    });
    return { m, b: milestoneBilling(m.amount.toString(), m.invoiceItems) };
  };

  beforeAll(async () => {
    t = await makeCompany(db, "MB");
    p = await t.project("550000", [
      { milestoneName: "Advance", amount: "137500", isBillingOnly: true },
      { milestoneName: "Design approval", amount: "137500" },
      { milestoneName: "Development", amount: "137500" },
      { milestoneName: "Delivery", amount: "137500", isFinal: true },
    ]);
  });
  afterAll(() => db.$disconnect());

  it("₹55,000 billed and paid on the ₹1,37,500 design milestone shows part paid, ₹82,500 left to bill", async () => {
    const design = p.milestones[1];
    const inv = await t.invoice("55000", { projectId: p.id, milestoneId: design.id, gst: "18" });
    await pay(inv.id, "64900");
    const { b } = await state(design.id);
    expect(b.state).toBe("PART_PAID");
    expect([n(b.billed), n(b.paid), n(b.toBill)]).toEqual([55000, 55000, 82500]);
  });

  it("can't bill more than what's left; the balance can be billed later", async () => {
    const design = p.milestones[1];
    await expect(t.invoice("90000", { projectId: p.id, milestoneId: design.id, gst: "18" })).rejects.toThrow(/only ₹82,500\.00 left to bill/);
    const rest = await t.invoice("82500", { projectId: p.id, milestoneId: design.id, gst: "18" });
    expect((await state(design.id)).b.state).toBe("PART_PAID"); // first part paid, second not yet
    await pay(rest.id, "97350");
    const { b } = await state(design.id);
    expect([b.state, n(b.paid), n(b.toBill)]).toEqual(["PAID", 137500, 0]);
    await expect(t.invoice("1000", { projectId: p.id, milestoneId: design.id })).rejects.toThrow(/already fully billed/);
  });

  it("client pays only ₹10,000 of a full-milestone invoice: part paid, ₹1,27,500 still due", async () => {
    const dev = p.milestones[2];
    const inv = await t.invoice("137500", { projectId: p.id, milestoneId: dev.id, gst: "18" });
    await pay(inv.id, "11800"); // ₹10,000 + GST
    const { b } = await state(dev.id);
    expect([b.state, n(b.paid), n(b.dueOnInvoices), n(b.toBill)]).toEqual(["PART_PAID", 10000, 127500, 0]);
  });

  it("a draft holds its share, so two drafts can't bill the same money twice", async () => {
    const delivery = p.milestones[3];
    const line = (amount: string) => ({ description: "Delivery part", quantity: "1", unitPrice: amount, gstRate: "0", milestoneId: delivery.id });
    await saveDraftInvoice(t.fm, { documentType: "TAX_INVOICE", clientId: t.client.id, projectId: p.id, invoiceDate: "2026-12-21", dueDate: "2027-01-15", lines: [line("100000")] }, undefined, db);
    await expect(
      saveDraftInvoice(t.fm, { documentType: "TAX_INVOICE", clientId: t.client.id, projectId: p.id, invoiceDate: "2026-12-21", dueDate: "2027-01-15", lines: [line("40000")] }, undefined, db),
    ).rejects.toThrow(/only ₹37,500\.00 left/);
    expect((await state(delivery.id)).b.state).toBe("NOT_ISSUED");
  });

  it("non-refundable advance billed in parts is earned only when the whole ₹1,37,500 is paid", async () => {
    const adv = p.milestones[0];
    const first = await t.invoice("50000", { projectId: p.id, milestoneId: adv.id, type: "ADVANCE_INVOICE", gst: "18" });
    await pay(first.id, "59000");
    expect((await state(adv.id)).m.status).toBe("PENDING"); // part paid → still held
    expect(await db.revenueEntry.count({ where: { milestoneId: adv.id } })).toBe(0);
    const second = await t.invoice("87500", { projectId: p.id, milestoneId: adv.id, type: "ADVANCE_INVOICE", gst: "18" });
    await pay(second.id, "103250");
    const { m } = await state(adv.id);
    expect(m.status).toBe("CONFIRMED");
    const rev = await db.revenueEntry.findMany({ where: { milestoneId: adv.id } });
    expect(rev.map((r) => [r.source, n(r.amount)])).toEqual([["ADVANCE_RELEASE", 137500]]);
  });
});
