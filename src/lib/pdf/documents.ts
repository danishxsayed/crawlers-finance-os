/**
 * Branded PDFs: invoices / proforma / credit & debit notes (PRD §7.6) and payment receipts (§8.5).
 * Pure functions: they take plain data and return a PDF Buffer.
 * Font: Inter (SIL OFL, assets/fonts) — includes the ₹ sign.
 */
import "server-only";
import path from "node:path";
import PDFDocument from "pdfkit";
import { D, formatMoney, type MoneyInput } from "@/lib/financial/money";
import { amountInWords } from "@/lib/india/words";
import { stateName } from "@/lib/india/states";
import QRCode from "qrcode";

const ASSETS = path.join(process.cwd(), "assets");
const FONT = { regular: path.join(ASSETS, "fonts/Inter-Regular.ttf"), semi: path.join(ASSETS, "fonts/Inter-SemiBold.ttf"), bold: path.join(ASSETS, "fonts/Inter-Bold.ttf") };
const LOGO = path.join(ASSETS, "logo.png");
const BRAND = "#F5016C";
const INK = "#0F1B2D";
const MUTED = "#5B6472";
const LINE = "#E4E7EC";
const PAGE = { margin: 40, width: 595.28, height: 841.89 };
const CONTENT_W = PAGE.width - PAGE.margin * 2;

export interface CompanyInfo {
  legalName: string;
  address?: string | null;
  gstin?: string | null;
  pan?: string | null;
  stateCode: string;
  registrationNumber?: string | null;
  email?: string | null;
  phone?: string | null;
  website?: string | null;
  bankDetails?: string | null;
  upiId?: string | null;
  invoiceTerms?: string | null;
  lutNumber?: string | null;
  signatoryName?: string | null;
  signatureImage?: Buffer | null;
  signatureHasText?: boolean;
}

export interface PartyInfo {
  clientName: string;
  companyName?: string | null;
  billingAddress?: string | null;
  gstin?: string | null;
  stateCode?: string | null;
  country: string;
  email?: string | null;
}

export interface InvoicePdfData {
  title: string; // "TAX INVOICE", "PROFORMA INVOICE", ...
  number: string | null; // null => draft
  status: string;
  documentType: string;
  invoiceDate: Date;
  dueDate?: Date | null;
  placeOfSupply?: string | null;
  taxType: "INTRA_STATE" | "INTER_STATE" | "ZERO_RATED" | "NONE";
  projectName?: string | null;
  reference?: string | null; // "Against invoice CT/INV/..."
  reason?: string | null;
  company: CompanyInfo;
  client: PartyInfo;
  lines: { description: string; sacCode?: string | null; quantity: MoneyInput; unitPrice: MoneyInput; discountAmount: MoneyInput; taxableAmount: MoneyInput; gstRate: MoneyInput; totalAmount: MoneyInput }[];
  totals: { subtotal: MoneyInput; discountAmount: MoneyInput; taxableAmount: MoneyInput; cgstAmount: MoneyInput; sgstAmount: MoneyInput; igstAmount: MoneyInput; taxAmount: MoneyInput; totalAmount: MoneyInput; amountPaid: MoneyInput; amountCredited: MoneyInput; balanceDue: MoneyInput };
  notes?: string | null;
}

export interface ReceiptPdfData {
  receiptNumber: string;
  paymentDate: Date;
  void?: boolean;
  company: CompanyInfo;
  client: PartyInfo;
  amountReceived: MoneyInput;
  tdsAmount: MoneyInput;
  grossAmount: MoneyInput;
  unallocatedAmount: MoneyInput;
  method: string;
  reference?: string | null;
  account: string;
  allocations: { invoiceNumber: string; allocated: MoneyInput; balanceAfter: MoneyInput }[];
  notes?: string | null;
}

const dateStr = (d?: Date | null) => (d ? d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }) : "—");
const money = (v: MoneyInput) => formatMoney(v);
const num = (v: MoneyInput) => new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(D(v).toNumber());
const qtyStr = (v: MoneyInput) => D(v).toDecimalPlaces(3).toString();

function newDoc(title: string) {
  const doc = new PDFDocument({ size: "A4", margin: PAGE.margin, bufferPages: true, info: { Title: title, Author: "Crawlers Technologies Finance OS" } });
  doc.registerFont("R", FONT.regular);
  doc.registerFont("S", FONT.semi);
  doc.registerFont("B", FONT.bold);
  doc.font("R").fillColor(INK);
  return doc;
}

function finish(doc: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      // The footer sits inside the bottom margin; without this PDFKit starts a blank extra page for it.
      doc.page.margins.bottom = 0;
      doc.font("R").fontSize(7.5).fillColor(MUTED)
        .text(`This is a computer-generated document.   Page ${i + 1} of ${range.count}`, PAGE.margin, PAGE.height - 28, { width: CONTENT_W, align: "center", lineBreak: false });
    }
    doc.end();
  });
}

function watermark(doc: PDFKit.PDFDocument, text: string) {
  doc.save();
  doc.rotate(-30, { origin: [PAGE.width / 2, PAGE.height / 2] });
  doc.font("B").fontSize(90).fillColor(BRAND).opacity(0.08).text(text, 0, PAGE.height / 2 - 60, { width: PAGE.width, align: "center", lineBreak: false });
  doc.restore();
  doc.opacity(1).fillColor(INK);
}

// Page grid: a left column and a right column that every section lines up to.
const RIGHT_W = 220;
const LEFT_W = CONTENT_W - RIGHT_W - 35;
const RIGHT_X = PAGE.margin + CONTENT_W - RIGHT_W;

/**
 * Header: logo + our company details on the left, document title + number/dates on
 * the right, then a brand rule. Returns the y after the header.
 */
function header(doc: PDFKit.PDFDocument, title: string, rows: [string, string][], company: CompanyInfo) {
  const top = PAGE.margin;
  try {
    doc.image(LOGO, PAGE.margin, top, { width: 130 });
  } catch {
    doc.font("B").fontSize(16).text("CRAWLERS TECHNOLOGIES", PAGE.margin, top);
  }
  // Our details under the logo
  let ly = top + 60;
  doc.font("B").fontSize(10).fillColor(INK).text(company.legalName, PAGE.margin, ly, { width: LEFT_W });
  ly = doc.y + 2;
  const lines = [
    company.address,
    [company.gstin && `GSTIN: ${company.gstin}`, company.pan && `PAN: ${company.pan}`].filter(Boolean).join("    "),
    company.registrationNumber && `CIN: ${company.registrationNumber}`,
    [company.phone && `Cell: ${company.phone}`, company.email].filter(Boolean).join("    "),
    company.website,
  ].filter(Boolean) as string[];
  for (const l of lines) {
    doc.font("R").fontSize(8.5).fillColor(INK).text(l, PAGE.margin, ly, { width: LEFT_W, lineGap: 1 });
    ly = doc.y + 1.5;
  }

  // Title + meta on the right
  doc.font("B").fontSize(18).fillColor(BRAND).text(title, RIGHT_X, top + 2, { width: RIGHT_W, align: "right" });
  let ry = top + 30;
  for (const [k, v] of rows) {
    doc.font("R").fontSize(8.5).fillColor(MUTED).text(k, RIGHT_X, ry, { width: 95 });
    doc.font("S").fontSize(8.5).fillColor(INK).text(v, RIGHT_X + 95, ry, { width: RIGHT_W - 95, align: "right" });
    ry += 14;
  }
  const after = Math.max(ly, ry) + 10;
  doc.moveTo(PAGE.margin, after).lineTo(PAGE.margin + CONTENT_W, after).lineWidth(1.2).strokeColor(BRAND).stroke();
  return after + 14;
}

function partyBlock(doc: PDFKit.PDFDocument, x: number, y: number, w: number, label: string, lines: (string | null | undefined)[]) {
  doc.font("S").fontSize(7.5).fillColor(MUTED).text(label.toUpperCase(), x, y, { width: w, characterSpacing: 0.6 });
  let cy = y + 12;
  lines.filter(Boolean).forEach((l, i) => {
    doc.font(i === 0 ? "B" : "R").fontSize(i === 0 ? 10 : 8.5).fillColor(INK).text(String(l), x, cy, { width: w });
    cy = doc.y + 1;
  });
  return cy;
}

function clientLines(p: PartyInfo) {
  return [
    p.companyName || p.clientName,
    p.companyName && p.companyName !== p.clientName ? `Attn: ${p.clientName}` : null,
    p.billingAddress,
    p.country === "IN" ? `${stateName(p.stateCode)}${p.stateCode ? ` (State code ${p.stateCode})` : ""}` : p.country,
    p.gstin ? `GSTIN: ${p.gstin}` : p.country === "IN" ? "Unregistered" : null,
  ];
}

function ensureSpace(doc: PDFKit.PDFDocument, y: number, needed: number) {
  if (y + needed > PAGE.height - 60) {
    doc.addPage();
    return PAGE.margin;
  }
  return y;
}

export async function renderInvoicePdf(d: InvoicePdfData): Promise<Buffer> {
  const doc = newDoc(`${d.title} ${d.number ?? "DRAFT"}`);
  const draft = !d.number;
  if (draft) watermark(doc, "DRAFT");
  if (d.status === "CANCELLED") watermark(doc, "CANCELLED");

  const rows: [string, string][] = [
    [d.documentType === "CREDIT_NOTE" ? "Credit note no." : d.documentType === "DEBIT_NOTE" ? "Debit note no." : "Invoice no.", d.number ?? "DRAFT"],
    ["Date", dateStr(d.invoiceDate)],
  ];
  if (d.dueDate && !["CREDIT_NOTE", "PROFORMA_INVOICE"].includes(d.documentType)) rows.push(["Due date", dateStr(d.dueDate)]);
  if (d.placeOfSupply) rows.push(["Place of supply", d.placeOfSupply === "96" ? "Outside India (96)" : `${stateName(d.placeOfSupply)} (${d.placeOfSupply})`]);
  let y = header(doc, d.title, rows, d.company);

  const y1 = partyBlock(doc, PAGE.margin, y, LEFT_W, "Bill to", clientLines(d.client));
  const refs = [d.projectName && `Project: ${d.projectName}`, d.reference, d.reason && `Reason: ${d.reason}`].filter(Boolean) as string[];
  const y2 = refs.length ? partyBlock(doc, RIGHT_X, y, RIGHT_W, "Details", ["", ...refs]) : y;
  y = Math.max(y1, y2) + 14;

  // Line items table
  const cols = [
    { k: "#", w: 18, a: "left" as const },
    { k: "Description", w: 170, a: "left" as const },
    { k: "Qty", w: 30, a: "right" as const },
    { k: "Rate", w: 66, a: "right" as const },
    { k: "Discount", w: 50, a: "right" as const },
    { k: "Taxable", w: 70, a: "right" as const },
    { k: "GST", w: 30, a: "right" as const },
    { k: "Amount", w: 0, a: "right" as const },
  ];
  const fixed = cols.reduce((a, c) => a + c.w, 0);
  cols[7].w += CONTENT_W - fixed; // last column takes the rest
  const drawHead = (yy: number) => {
    doc.rect(PAGE.margin, yy, CONTENT_W, 18).fill("#FDE6F0");
    let x = PAGE.margin + 4;
    doc.font("S").fontSize(7.5).fillColor(INK);
    for (const c of cols) {
      doc.text(c.k.toUpperCase(), x, yy + 5.5, { width: c.w - 6, align: c.a, characterSpacing: 0.3 });
      x += c.w;
    }
    return yy + 18;
  };
  y = drawHead(y);
  d.lines.forEach((l, i) => {
    const desc = l.sacCode ? `${l.description}\nSAC ${l.sacCode}` : l.description;
    doc.font("R").fontSize(8.5);
    const h = Math.max(doc.heightOfString(desc, { width: cols[1].w - 6 }), 10) + 10;
    if (y + h > PAGE.height - 80) {
      doc.addPage();
      y = drawHead(PAGE.margin);
    }
    const vals = [
      String(i + 1), desc, qtyStr(l.quantity), num(l.unitPrice), D(l.discountAmount).isZero() ? "—" : num(l.discountAmount),
      num(l.taxableAmount), d.taxType === "NONE" || d.taxType === "ZERO_RATED" ? "—" : `${D(l.gstRate).toString()}%`, num(D(l.totalAmount)),
    ];
    let x = PAGE.margin + 4;
    vals.forEach((v, j) => {
      doc.font(j === 1 ? "R" : "R").fontSize(8.5).fillColor(INK).text(v, x, y + 5, { width: cols[j].w - 6, align: cols[j].a });
      x += cols[j].w;
    });
    y += h;
    doc.moveTo(PAGE.margin, y).lineTo(PAGE.margin + CONTENT_W, y).lineWidth(0.5).strokeColor(LINE).stroke();
  });

  // Totals
  const t = d.totals;
  const totalRows: [string, MoneyInput, boolean?][] = [["Subtotal", t.subtotal]];
  if (!D(t.discountAmount).isZero()) totalRows.push(["Discount", D(t.discountAmount).negated()]);
  totalRows.push(["Taxable value", t.taxableAmount]);
  if (d.taxType === "INTRA_STATE") {
    totalRows.push(["CGST", t.cgstAmount], ["SGST", t.sgstAmount]);
  } else if (d.taxType === "INTER_STATE") {
    totalRows.push(["IGST", t.igstAmount]);
  }
  totalRows.push(["Total", t.totalAmount, true]);
  const receivable = !["PROFORMA_INVOICE", "CREDIT_NOTE"].includes(d.documentType) && !draft;
  if (receivable && (!D(t.amountPaid).isZero() || !D(t.amountCredited).isZero())) {
    if (!D(t.amountPaid).isZero()) totalRows.push(["Amount received", D(t.amountPaid).negated()]);
    if (!D(t.amountCredited).isZero()) totalRows.push(["Credit notes", D(t.amountCredited).negated()]);
    totalRows.push(["Balance due", t.balanceDue, true]);
  }
  const payable = !["CREDIT_NOTE"].includes(d.documentType) && (!!d.company.bankDetails || !!d.company.upiId);
  y = ensureSpace(doc, y + 12, totalRows.length * 17 + 40);
  const top = y;

  // Right column: totals, then the signature under them
  let ry = top;
  for (const [k, v, strong] of totalRows) {
    if (strong) doc.rect(RIGHT_X, ry - 4, RIGHT_W, 20).fill(k === "Balance due" ? "#FDE6F0" : "#F7F8FA");
    doc.font(strong ? "B" : "R").fontSize(strong ? 10 : 8.5).fillColor(INK).text(k, RIGHT_X + 8, ry + (strong ? 1 : 0), { width: 110 });
    doc.font(strong ? "B" : "S").fontSize(strong ? 10 : 8.5).fillColor(INK).text(money(v), RIGHT_X + 110, ry + (strong ? 1 : 0), { width: RIGHT_W - 118, align: "right" });
    ry += strong ? 23 : 16;
  }

  // Left column: amount in words, then how to pay
  doc.font("S").fontSize(7.5).fillColor(MUTED).text("AMOUNT IN WORDS", PAGE.margin, top, { width: LEFT_W, characterSpacing: 0.5 });
  doc.font("S").fontSize(9).fillColor(INK).text(amountInWords(t.totalAmount), PAGE.margin, doc.y + 2, { width: LEFT_W });
  let ly = doc.y + 12;

  // Notes and terms under the amount in words (left column)
  const notes: [string, string][] = [];
  if (d.documentType === "PROFORMA_INVOICE") notes.push(["Note", "This is a proforma invoice (quotation), not a tax invoice. A tax invoice will be issued on payment / supply."]);
  if (d.taxType === "ZERO_RATED") notes.push(["Export", `Supply meant for export under LUT${d.company.lutNumber ? ` No. ${d.company.lutNumber}` : ""} without payment of IGST.`]);
  if (d.notes) notes.push(["Notes", d.notes]);
  if (d.company.invoiceTerms && d.documentType !== "CREDIT_NOTE") notes.push(["Terms & conditions", d.company.invoiceTerms]);
  for (const [k, v] of notes) {
    doc.font("S").fontSize(7.5).fillColor(MUTED).text(k.toUpperCase(), PAGE.margin, ly, { width: LEFT_W, characterSpacing: 0.5 });
    doc.font("R").fontSize(8.5).fillColor(INK).text(v, PAGE.margin, doc.y + 2, { width: LEFT_W });
    ly = doc.y + 10;
  }

  // Signature lines up under the totals
  const sigH = d.company.signatureImage ? 100 : 70;
  let sy = ry + 14;
  if (sy + sigH > PAGE.height - 50) {
    doc.addPage();
    sy = PAGE.margin;
    ly = PAGE.margin;
  }
  drawSignature(doc, d.company, sy);
  y = Math.max(ly, sy + sigH) + 10;

  // How to pay: full-width box at the bottom of the page
  if (payable) {
    const due = draft || d.documentType === "PROFORMA_INVOICE" ? D(t.totalAmount) : D(t.balanceDue);
    y = ensureSpace(doc, y, 120);
    y = await paymentBox(doc, PAGE.margin, y, CONTENT_W, d.company, due, d.number) + 4;
  }

  return finish(doc);
}

/**
 * Signatory block, bottom right. With an uploaded signature the image is printed
 * (it may already carry "For <company>" and the designation, e.g. a stamp); without
 * one, a line is left to sign by hand.
 */
function drawSignature(doc: PDFKit.PDFDocument, c: CompanyInfo, y: number) {
  const W = 190;
  const sx = PAGE.margin + CONTENT_W - W;
  const img = c.signatureImage;
  if (img && img.length) {
    let top = y;
    if (!c.signatureHasText) {
      doc.font("S").fontSize(8.5).fillColor(INK).text(`For ${c.legalName}`, sx, y, { width: W, align: "right" });
      top = y + 14;
    }
    try {
      doc.image(img, sx + 20, top, { fit: [W - 20, 62], align: "right", valign: "bottom" });
    } catch {
      /* unreadable image: fall back to the blank line below */
    }
    const lineY = top + 64;
    if (!c.signatureHasText) {
      doc.moveTo(sx + 40, lineY).lineTo(sx + W, lineY).lineWidth(0.5).strokeColor(MUTED).stroke();
    }
    doc.font("R").fontSize(8).fillColor(MUTED).text(c.signatoryName ?? "Authorised Signatory", sx, lineY + 4, { width: W, align: "right" });
    return;
  }
  doc.font("S").fontSize(8.5).fillColor(INK).text(`For ${c.legalName}`, sx, y, { width: W, align: "right" });
  doc.moveTo(sx + 40, y + 42).lineTo(sx + W, y + 42).lineWidth(0.5).strokeColor(MUTED).stroke();
  doc.font("R").fontSize(8).fillColor(MUTED).text(c.signatoryName ?? "Authorised Signatory", sx, y + 46, { width: W, align: "right" });
}

/**
 * "Payment details" box: UPI scan-to-pay QR (for the amount due) + bank details,
 * styled like Crawlers' own payment block. Returns the y below the box.
 */
async function paymentBox(doc: PDFKit.PDFDocument, x: number, y: number, w: number, c: CompanyInfo, due: MoneyInput, ref: string | null) {
  const pad = 10;
  const qrSize = 82;
  const showQr = !!c.upiId && D(due).gt(0);
  let qr: Buffer | null = null;
  if (showQr) {
    // UPI deep link (NPCI spec): payee VPA left as is, other values URL-encoded.
    const link = `upi://pay?pa=${c.upiId}&pn=${encodeURIComponent(c.legalName.slice(0, 50))}&am=${D(due).toFixed(2)}&cu=INR${ref ? `&tn=${encodeURIComponent(ref)}` : ""}`;
    qr = await QRCode.toBuffer(link, { type: "png", margin: 1, width: 360, errorCorrectionLevel: "M" });
  }
  const tx = x + pad + (qr ? qrSize + 14 : 0);
  const tw = w - (tx - x) - pad;
  const bank = (c.bankDetails ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const caption = [qr && "Scan to pay via any UPI app", ref && `Please mention ${ref} in payment remarks`].filter(Boolean).join(" · ");
  doc.font("R").fontSize(8.5);
  const textH = 14 + bank.reduce((h, l) => h + doc.heightOfString(l, { width: tw }) + 2, 0) + (c.upiId ? 12 : 0)
    + (caption ? doc.fontSize(7.5).heightOfString(caption, { width: tw }) + 6 : 0);
  const h = Math.max(qr ? qrSize + pad * 2 : 0, textH + pad * 2);
  doc.roundedRect(x, y, w, h, 4).lineWidth(0.8).strokeColor(LINE).stroke();
  if (qr) {
    doc.rect(x + pad - 3, y + pad - 3, qrSize + 6, qrSize + 6).fill(BRAND);
    doc.rect(x + pad, y + pad, qrSize, qrSize).fill("#FFFFFF");
    doc.image(qr, x + pad + 2, y + pad + 2, { width: qrSize - 4, height: qrSize - 4 });
  }
  let ty = y + pad;
  doc.font("B").fontSize(8).fillColor(BRAND).text("PAYMENT DETAILS", tx, ty, { width: tw, characterSpacing: 0.5 });
  ty = doc.y + 4;
  for (const l of bank) {
    const m = l.match(/^([^:]{2,24}):\s*(.+)$/);
    if (m) {
      doc.font("R").fontSize(8.5).fillColor(MUTED).text(`${m[1]}: `, tx, ty, { width: tw, continued: true }).font("S").fillColor(INK).text(m[2]);
    } else doc.font("R").fontSize(8.5).fillColor(INK).text(l, tx, ty, { width: tw });
    ty = doc.y + 2;
  }
  if (c.upiId) {
    doc.font("R").fontSize(8.5).fillColor(MUTED).text("UPI ID: ", tx, ty, { width: tw, continued: true }).font("S").fillColor(INK).text(c.upiId);
    ty = doc.y + 2;
  }
  if (caption) doc.font("R").fontSize(7.5).fillColor(MUTED).text(caption, tx, ty + 4, { width: tw });
  return y + h + 10;
}

export async function renderReceiptPdf(r: ReceiptPdfData): Promise<Buffer> {
  const doc = newDoc(`Receipt ${r.receiptNumber}`);
  if (r.void) watermark(doc, "VOID");
  let y = header(doc, "PAYMENT RECEIPT", [
    ["Receipt no.", r.receiptNumber],
    ["Date", dateStr(r.paymentDate)],
  ], r.company);
  y = partyBlock(doc, PAGE.margin, y, LEFT_W, "Received from", clientLines(r.client)) + 14;

  doc.rect(PAGE.margin, y, CONTENT_W, 46).fill("#FDE6F0");
  doc.font("R").fontSize(8.5).fillColor(MUTED).text("Amount settled", PAGE.margin + 12, y + 8);
  doc.font("B").fontSize(18).fillColor(INK).text(money(r.grossAmount), PAGE.margin + 12, y + 20);
  doc.font("R").fontSize(8.5).fillColor(INK).text(amountInWords(r.grossAmount), PAGE.margin + 200, y + 18, { width: CONTENT_W - 212 });
  y += 60;

  const rows: [string, string][] = [
    ["Received in bank / cash", money(r.amountReceived)],
    ["TDS deducted by client", money(r.tdsAmount)],
    ["Payment method", r.method],
    ["Reference (UTR / UPI / cheque)", r.reference ?? "—"],
    ["Deposited to", r.account],
  ];
  for (const [k, v] of rows) {
    doc.font("R").fontSize(9).fillColor(MUTED).text(k, PAGE.margin, y, { width: 200 });
    doc.font("S").fontSize(9).fillColor(INK).text(v, PAGE.margin + 200, y, { width: CONTENT_W - 200 });
    y += 16;
  }
  y += 10;

  doc.rect(PAGE.margin, y, CONTENT_W, 18).fill("#F7F8FA");
  doc.font("S").fontSize(7.5).fillColor(INK);
  doc.text("APPLIED TO INVOICE", PAGE.margin + 6, y + 5.5, { width: 200 });
  doc.text("AMOUNT APPLIED", PAGE.margin + 220, y + 5.5, { width: 140, align: "right" });
  doc.text("INVOICE BALANCE NOW", PAGE.margin + 370, y + 5.5, { width: CONTENT_W - 376, align: "right" });
  y += 22;
  for (const a of r.allocations) {
    doc.font("R").fontSize(9).fillColor(INK).text(a.invoiceNumber, PAGE.margin + 6, y, { width: 200 });
    doc.text(money(a.allocated), PAGE.margin + 220, y, { width: 140, align: "right" });
    doc.text(money(a.balanceAfter), PAGE.margin + 370, y, { width: CONTENT_W - 376, align: "right" });
    y += 16;
  }
  if (r.allocations.length === 0) {
    doc.font("R").fontSize(9).fillColor(MUTED).text("Not yet applied to an invoice.", PAGE.margin + 6, y);
    y += 16;
  }
  if (!D(r.unallocatedAmount).isZero()) {
    doc.font("S").fontSize(9).fillColor(INK).text(`Advance / credit held for future invoices: ${money(r.unallocatedAmount)}`, PAGE.margin + 6, y + 4);
    y += 20;
  }
  if (r.notes) {
    doc.font("R").fontSize(8.5).fillColor(MUTED).text(r.notes, PAGE.margin, y + 8, { width: CONTENT_W });
    y = doc.y;
  }
  y = ensureSpace(doc, y + 30, r.company.signatureImage ? 100 : 70);
  drawSignature(doc, r.company, y);
  return finish(doc);
}
