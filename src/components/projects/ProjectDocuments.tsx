"use client";

import { useActionState, useRef, useState } from "react";
import { removeProjectDocumentAction, uploadProjectDocumentsAction } from "@/app/(app)/projects/actions";
import type { ActionState } from "@/lib/actions/result";
import { toast } from "@/components/ui/Toaster";
import { ConfirmButton, Submit } from "@/components/ui/form";

export const DOC_CATEGORIES = [
  ["QUOTATION", "Quotation"], ["AGREEMENT", "Agreement"], ["NDA", "NDA"], ["PURCHASE_ORDER", "Purchase order"], ["OTHER", "Other"],
] as const;
const LABEL: Record<string, string> = Object.fromEntries(DOC_CATEGORIES);
/** File picker filter: what the server accepts for project files. */
export const PROJECT_FILE_ACCEPT = ".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png,.webp";

export type ProjectDoc = {
  id: string; fileName: string; category: string | null; sizeBytes: number; mimeType: string; uploadedByName: string; uploadedOn: string;
};

const size = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const kind = (m: string) =>
  m === "application/pdf" ? "PDF" : m.startsWith("image/") ? "Image" : m.includes("word") ? "Word" : m.includes("sheet") || m.includes("excel") ? "Excel" : "File";

/** Quotation, agreement, NDA and other files kept with a project. */
export function ProjectDocuments({ projectId, docs, canManage }: { projectId: string; docs: ProjectDoc[]; canManage: boolean }) {
  const form = useRef<HTMLFormElement>(null);
  const [picked, setPicked] = useState(0);
  const [, upload] = useActionState<ActionState, FormData>(async (prev, fd) => {
    const r = await uploadProjectDocumentsAction(prev, fd);
    if (r?.error) toast(r.error, "error");
    else if (r?.message) {
      toast(r.message);
      form.current?.reset();
      setPicked(0);
    }
    return r;
  }, undefined);
  const [, remove] = useActionState<ActionState, FormData>(async (prev, fd) => {
    const r = await removeProjectDocumentAction(prev, fd);
    if (r?.error) toast(r.error, "error");
    else if (r?.message) toast(r.message);
    return r;
  }, undefined);

  const order = DOC_CATEGORIES.map(([k]) => k as string);
  const sorted = [...docs].sort((a, b) => order.indexOf(a.category ?? "OTHER") - order.indexOf(b.category ?? "OTHER"));
  const missing = (["QUOTATION", "AGREEMENT"] as const).filter((c) => !docs.some((d) => d.category === c));

  return (
    <section className="rounded-lg border border-line bg-surface" aria-label="Documents">
      <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
        <h2 className="font-medium">Documents</h2>
        <span className="text-xs text-ink-muted">{docs.length === 0 ? "None yet" : `${docs.length} file${docs.length === 1 ? "" : "s"}`}</span>
      </div>
      <div className="space-y-4 p-5">
        {sorted.length > 0 ? (
          <ul className="divide-y divide-line">
            {sorted.map((d) => (
              <li key={d.id} className="py-3 first:pt-0 last:pb-0">
                <div className="flex items-start gap-2">
                  <span className="mt-0.5 shrink-0 rounded bg-brand/10 px-1.5 py-0.5 text-[11px] font-medium text-brand-ink">{LABEL[d.category ?? "OTHER"] ?? "Other"}</span>
                  <a href={`/api/documents/${d.id}`} target="_blank" rel="noopener" className="min-w-0 break-words text-sm font-medium leading-snug hover:text-brand-ink hover:underline">
                    {d.fileName}
                  </a>
                </div>
                <p className="mt-1 text-xs text-ink-muted">{kind(d.mimeType)} · {size(d.sizeBytes)} · {d.uploadedByName}, {d.uploadedOn}</p>
                <div className="mt-1.5 flex items-center gap-3 text-xs">
                  <a href={`/api/documents/${d.id}?download=1`} className="text-brand-ink underline" aria-label={`Download ${d.fileName}`}>Download</a>
                  {canManage && (
                    <form action={remove} className="inline">
                      <input type="hidden" name="documentId" value={d.id} />
                      <ConfirmButton label="Remove" variant="small" confirmLabel="Remove" question={`Remove ${d.fileName}?`} />
                    </form>
                  )}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-ink-muted">Keep the quotation, signed agreement and NDA here so anyone on the team can find them later.</p>
        )}
        {canManage && docs.length > 0 && missing.length > 0 && (
          <p className="text-xs text-pending">Missing: {missing.map((c) => LABEL[c].toLowerCase()).join(" and ")}</p>
        )}

        {canManage && (
          <form ref={form} action={upload} className="space-y-2 rounded-md border border-dashed border-line p-3">
            <input type="hidden" name="projectId" value={projectId} />
            <label className="block text-sm">
              <span className="mb-1 block text-xs font-medium text-ink-muted">Add a file</span>
              <select name="category" defaultValue={missing[0] ?? "OTHER"} className="w-full rounded-md border border-line bg-surface px-2 py-1.5 text-sm" aria-label="What is it?">
                {DOC_CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <input
              type="file" name="files" multiple accept={PROJECT_FILE_ACCEPT} aria-label="Files"
              onChange={(e) => setPicked(e.currentTarget.files?.length ?? 0)}
              className="block w-full text-xs file:mr-2 file:rounded file:border-0 file:bg-canvas file:px-2 file:py-1.5 file:text-sm"
            />
            <Submit disabled={picked === 0} className="w-full">{picked > 1 ? `Upload ${picked} files` : "Upload"}</Submit>
            <p className="text-xs text-ink-muted">PDF, Word, Excel or photos · up to 15 MB each · only your team can open them</p>
          </form>
        )}
      </div>
    </section>
  );
}
