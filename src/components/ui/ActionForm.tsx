"use client";

import { useActionState } from "react";
import type { ActionState } from "@/lib/actions/result";
import { cn } from "@/lib/utils/cn";
import { toast } from "./Toaster";

type ServerAction = (prev: ActionState, form: FormData) => Promise<ActionState>;

/** Generic small form: posts to a server action and shows the result as a toast. */
export function ActionForm({
  action, hidden, children, className, inline = true,
}: { action: ServerAction; hidden?: Record<string, string>; children: React.ReactNode; className?: string; inline?: boolean }) {
  const [, run] = useActionState<ActionState, FormData>(async (prev, form) => {
    const r = await action(prev, form);
    if (r?.error) toast(Object.values(r.fields ?? {})[0] ?? r.error, "error");
    else if (r?.message) toast(r.message);
    return r;
  }, undefined);
  return (
    <form action={run} className={cn(inline ? "inline-flex flex-wrap items-center gap-2" : "space-y-2", className)}>
      {Object.entries(hidden ?? {}).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      {children}
    </form>
  );
}
