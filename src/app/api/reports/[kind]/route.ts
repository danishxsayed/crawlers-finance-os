import { NextResponse } from "next/server";
import { getActor } from "@/lib/auth/context";
import { can } from "@/lib/permissions";
import { prisma } from "@/lib/db/prisma";
import { toCsv, toPdf, toXlsx } from "@/lib/export/tables";
import { buildReport, isReportKind } from "@/modules/reports/report.tables";
import { resolvePeriod } from "@/modules/reports/report.service";
import { writeAudit } from "@/modules/audit/audit";
import { BusinessError } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ kind: string }> }) {
  const actor = await getActor();
  if (!actor) return new NextResponse("Not signed in", { status: 401 });
  if (!can(actor, "report.export")) return new NextResponse("Your role can't export reports", { status: 403 });
  const { kind } = await params;
  if (!isReportKind(kind)) return new NextResponse("Unknown report", { status: 404 });
  const q = new URL(req.url).searchParams;
  const format = q.get("format") ?? "csv";
  const company = await prisma.company.findUniqueOrThrow({ where: { id: actor.companyId }, select: { legalName: true, financialYearStartMonth: true } });
  const period = resolvePeriod(q.get("p") ?? undefined, q.get("from") ?? undefined, q.get("to") ?? undefined, company.financialYearStartMonth);
  let table;
  try {
    table = await buildReport(actor, kind, period.range, period.label);
  } catch (e) {
    if (e instanceof BusinessError) return new NextResponse(e.message, { status: 403 });
    throw e;
  }
  const base = `${kind}-${period.label.replace(/[^\w-]+/g, "-").replace(/-+/g, "-").toLowerCase()}`;
  await writeAudit(prisma, { companyId: actor.companyId, userId: actor.userId, action: "report.export", entityType: "Report", entityId: kind, newValues: { format, period: period.label } });
  const headers = (type: string, ext: string) => ({ "Content-Type": type, "Content-Disposition": `attachment; filename="${base}.${ext}"`, "Cache-Control": "private, no-store" });
  if (format === "xlsx") return new NextResponse(new Uint8Array(await toXlsx(table)), { headers: headers("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx") });
  if (format === "pdf") return new NextResponse(new Uint8Array(await toPdf(table, company.legalName)), { headers: headers("application/pdf", "pdf") });
  return new NextResponse(toCsv(table), { headers: headers("text/csv; charset=utf-8", "csv") });
}
