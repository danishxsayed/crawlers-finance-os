"use client";

import { useActionState } from "react";
import { projectCommand } from "@/app/(app)/projects/actions";
import type { ActionState } from "@/lib/actions/result";
import { cn } from "@/lib/utils/cn";
import { toast } from "@/components/ui/Toaster";

/** Small form that runs a project command; result is shown as a toast. */
export function CommandForm({
  command, projectId, hidden, children, className, inline = true,
}: { command: string; projectId: string; hidden?: Record<string, string>; children: React.ReactNode; className?: string; inline?: boolean }) {
  // Toast from the action itself: the button may disappear once the page updates.
  const [, action] = useActionState<ActionState, FormData>(async (prev, form) => {
    const r = await projectCommand(prev, form);
    const firstField = r?.fields ? Object.values(r.fields).find(Boolean) : undefined;
    if (r?.error) toast(firstField && r.error.startsWith("Please fix") ? firstField : r.error, "error");
    else if (r?.message) toast(r.message);
    return r;
  }, undefined);
  return (
    <form action={action} className={cn(inline ? "inline-flex flex-wrap items-center gap-2" : "space-y-2", className)}>
      <input type="hidden" name="command" value={command} />
      <input type="hidden" name="projectId" value={projectId} />
      {Object.entries(hidden ?? {}).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      {children}
    </form>
  );
}
