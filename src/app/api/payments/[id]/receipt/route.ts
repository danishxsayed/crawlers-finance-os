import { NextResponse } from "next/server";
import { getActor } from "@/lib/auth/context";
import { receiptPdf } from "@/modules/invoices/invoice.pdf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await getActor();
  if (!actor) return new NextResponse("Not signed in", { status: 401 });
  const { id } = await params;
  const pdf = await receiptPdf(actor, id);
  if (!pdf) return new NextResponse("Not found", { status: 404 });
  const download = new URL(req.url).searchParams.has("download");
  return new NextResponse(new Uint8Array(pdf.buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${pdf.filename}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
