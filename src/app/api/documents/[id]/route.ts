import { NextResponse } from "next/server";
import { getActor } from "@/lib/auth/context";
import { readDocument } from "@/modules/documents/document.service";
import { BusinessError } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await getActor();
  if (!actor) return new NextResponse("Not signed in", { status: 401 });
  const { id } = await params;
  try {
    const r = await readDocument(actor, id);
    if (!r) return new NextResponse("Not found", { status: 404 });
    return new NextResponse(new Uint8Array(r.buffer), {
      headers: {
        "Content-Type": r.doc.mimeType,
        "Content-Disposition": `inline; filename="${r.doc.fileName.replace(/"/g, "")}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    if (e instanceof BusinessError) return new NextResponse("Not found", { status: 404 });
    throw e;
  }
}
