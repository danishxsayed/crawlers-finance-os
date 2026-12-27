/**
 * Export a report table to CSV, Excel or PDF (PRD §11.6). One shape for every
 * report so the three formats always show the same numbers.
 * Money cells are passed as strings with 2 decimals (exact), never floats.
 */
import "server-only";
import path from "node:path";
import PDFDocument from "pdfkit";
import ExcelJS from "exceljs";
import { formatMoney } from "@/lib/financial/money";

export type Cell = string | number | null;
export interface Column { label: string; kind?: "text" | "money" | "number" | "percent" | "date"; width?: number }
export interface TableData {
  title: string;
  subtitle: string; // period
  columns: Column[];
  rows: Cell[][];
  totals?: Cell[];
  notes?: string[];
  /** Key–value block shown above the table (monthly report summary). Money values as "1234.00". */
  summary?: [string, string][];
}

const BRAND = "#F5016C";
const INK = "#0F1B2D";
const MUTED = "#5B6472";
const LINE = "#E4E7EC";
const FONT = path.join(process.cwd(), "assets/fonts/Inter-Regular.ttf");
const FONT_SEMI = path.join(process.cwd(), "assets/fonts/Inter-SemiBold.ttf");
const LOGO = path.join(process.cwd(), "assets/logo.png");
const isNum = (v: string) => /^-?\d+(\.\d+)?$/.test(v);

/** Spreadsheet apps execute cells starting with these — neutralise them (CSV/formula injection). */
const safe = (v: string) => (/^[=+\-@\t\r]/.test(v) && !isNum(v) ? "'" + v : v);

export function toCsv(t: TableData): string {
  const esc = (v: Cell) => {
    const s = v == null ? "" : safe(String(v));
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines: Cell[][] = [[t.title], [t.subtitle], ...(t.summary ?? []).map(([k, v]) => [k, v]), [], t.columns.map((c) => c.label), ...t.rows, ...(t.totals ? [t.totals] : []), ...(t.notes ?? []).map((n) => [n])];
  return "﻿" + lines.map((r) => r.map(esc).join(",")).join("\r\n") + "\r\n";
}

export async function toXlsx(t: TableData): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Crawlers Finance OS";
  const ws = wb.addWorksheet(t.title.slice(0, 31).replace(/[\\/?*[\]:]/g, " "));
  ws.addRow([t.title]).font = { bold: true, size: 14 };
  ws.addRow([t.subtitle]).font = { color: { argb: "FF5B6472" } };
  for (const [k, v] of t.summary ?? []) {
    const r = ws.addRow([k, isNum(v) ? Number(v) : v]);
    if (isNum(v)) r.getCell(2).numFmt = "#,##,##0.00";
  }
  ws.addRow([]);
  const head = ws.addRow(t.columns.map((c) => c.label));
  head.font = { bold: true, color: { argb: "FFFFFFFF" } };
  head.eachCell((c) => (c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF5016C" } }));
  const fmt = (c: Column) => (c.kind === "money" ? "#,##,##0.00" : c.kind === "percent" ? '0.0"%"' : c.kind === "date" ? "dd-mmm-yyyy" : undefined);
  const add = (row: Cell[], bold = false) => {
    const r = ws.addRow(
      row.map((v, i) => {
        const k = t.columns[i]?.kind;
        if (v == null || v === "") return null;
        if ((k === "money" || k === "number" || k === "percent") && isNum(String(v))) return Number(v);
        if (k === "date" && typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return new Date(v + "T00:00:00Z");
        return typeof v === "string" ? safe(v) : v;
      }),
    );
    t.columns.forEach((c, i) => {
      const f = fmt(c);
      if (f) r.getCell(i + 1).numFmt = f;
    });
    if (bold) r.font = { bold: true };
  };
  t.rows.forEach((r) => add(r));
  if (t.totals) add(t.totals, true);
  for (const n of t.notes ?? []) ws.addRow([n]).font = { italic: true, color: { argb: "FF5B6472" } };
  ws.columns.forEach((col, i) => {
    const k = t.columns[i]?.kind;
    col.width = t.columns[i]?.width ?? (!k || k === "text" ? 28 : k === "date" ? 13 : 16);
  });
  ws.views = [{ state: "frozen", ySplit: head.number }];
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export function toPdf(t: TableData, company: string): Promise<Buffer> {
  const landscape = t.columns.length > 6;
  const doc = new PDFDocument({ size: "A4", layout: landscape ? "landscape" : "portrait", margin: 36, bufferPages: true, info: { Title: t.title, Author: company } });
  doc.registerFont("r", FONT).registerFont("s", FONT_SEMI).font("r");
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((res) => doc.on("end", () => res(Buffer.concat(chunks))));
  const W = doc.page.width - 72;
  const x0 = 36;
  try {
    doc.image(LOGO, x0, 30, { height: 26 });
  } catch {
    /* logo optional */
  }
  doc.font("s").fontSize(15).fillColor(INK).text(t.title, x0, 64);
  doc.font("r").fontSize(9).fillColor(MUTED).text(`${company} · ${t.subtitle}`);
  doc.moveDown(0.6);
  if (t.summary?.length) {
    for (const [k, v] of t.summary) {
      const y = doc.y;
      doc.font("r").fillColor(MUTED).fontSize(9).text(k, x0, y, { width: W * 0.5 });
      doc.font("s").fillColor(INK).text(isNum(v) ? formatMoney(v) : v, x0 + W * 0.5, y, { width: W * 0.3, align: "right" });
      doc.x = x0;
    }
    doc.moveDown(0.8);
  }
  const fixed: number[] = t.columns.map((c) => (c.kind && c.kind !== "text" ? (c.kind === "date" ? 64 : c.kind === "percent" || c.kind === "number" ? 50 : 84) : 0));
  const textCols = t.columns.filter((c) => !c.kind || c.kind === "text").length || 1;
  const rest = Math.max(60, (W - fixed.reduce((a, b) => a + b, 0)) / textCols);
  const widths = fixed.map((f) => f || rest);
  const cell = (v: Cell, c: Column) => {
    if (v == null || v === "") return "";
    if (c.kind === "money") return formatMoney(String(v));
    if (c.kind === "percent") return `${Number(v).toFixed(1)}%`;
    if (c.kind === "date" && typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v))
      return new Date(v + "T00:00:00Z").toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
    return String(v);
  };
  const drawRow = (vals: string[], opts: { head?: boolean; bold?: boolean } = {}) => {
    doc.fontSize(8).font(opts.head || opts.bold ? "s" : "r");
    const h = Math.max(...vals.map((v, i) => doc.heightOfString(v || " ", { width: widths[i] - 8 }))) + 8;
    if (doc.y + h > doc.page.height - 50) {
      doc.addPage();
      doc.y = 36;
      if (!opts.head) drawRow(t.columns.map((c) => c.label), { head: true });
      doc.fontSize(8).font(opts.head || opts.bold ? "s" : "r");
    }
    const y = doc.y;
    if (opts.head) doc.rect(x0, y, W, h).fill(BRAND);
    else doc.moveTo(x0, y + h).lineTo(x0 + W, y + h).lineWidth(0.5).strokeColor(LINE).stroke();
    let x = x0;
    vals.forEach((v, i) => {
      const right = t.columns[i].kind && t.columns[i].kind !== "text" && t.columns[i].kind !== "date";
      doc.fillColor(opts.head ? "#FFFFFF" : INK).text(v, x + 4, y + 4, { width: widths[i] - 8, align: right ? "right" : "left" });
      x += widths[i];
    });
    doc.x = x0;
    doc.y = y + h;
  };
  drawRow(t.columns.map((c) => c.label), { head: true });
  if (!t.rows.length) doc.font("r").fontSize(9).fillColor(MUTED).text("Nothing in this period.", x0, doc.y + 6);
  for (const r of t.rows) drawRow(r.map((v, i) => cell(v, t.columns[i])));
  if (t.totals) drawRow(t.totals.map((v, i) => cell(v, t.columns[i])), { bold: true });
  if (t.notes?.length) {
    doc.moveDown(0.8);
    doc.font("r").fontSize(8).fillColor(MUTED);
    for (const n of t.notes) doc.text(n, x0, doc.y, { width: W });
  }
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(i);
    doc.page.margins.bottom = 0; // footer sits in the margin; don't let PDFKit add a page for it
    doc.font("r").fontSize(7).fillColor(MUTED)
      .text(`Generated ${new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} · Page ${i + 1} of ${range.count}`, x0, doc.page.height - 28, { width: W, align: "right", lineBreak: false });
  }
  doc.end();
  return done;
}
