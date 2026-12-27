"use client";

import { useActionState } from "react";
import Link from "next/link";
import { saveDetailsAction } from "@/app/(app)/projects/actions";
import type { ActionState } from "@/lib/actions/result";
import { FormMessage, SelectField, Submit, TextArea, TextField } from "@/components/ui/form";
import { buttonClass } from "@/components/ui";

export function DetailsForm({ initial, members }: { initial: Record<string, string>; members: { id: string; name: string }[] }) {
  const [state, action] = useActionState<ActionState, FormData>(saveDetailsAction, undefined);
  const v = { ...initial, ...state?.values };
  const f = state?.fields ?? {};
  return (
    <form action={action} className="max-w-2xl space-y-4">
      <input type="hidden" name="id" value={v.id} />
      <FormMessage error={state?.error} />
      <TextField label="Project name" name="projectName" defaultValue={v.projectName} error={f.projectName} required />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField label="Project manager" name="projectManagerId" defaultValue={v.projectManagerId} options={[{ value: "", label: "—" }, ...members.map((m) => ({ value: m.id, label: m.name }))]} />
        <TextField label="Expected completion" name="expectedCompletionDate" type="date" defaultValue={v.expectedCompletionDate} error={f.expectedCompletionDate} />
      </div>
      <TextArea label="Description" name="description" defaultValue={v.description} />
      <TextArea label="Internal notes" name="internalNotes" defaultValue={v.internalNotes} />
      <div className="flex gap-2">
        <Submit>Save</Submit>
        <Link href={`/projects/${v.id}`} className={buttonClass.secondary}>Cancel</Link>
      </div>
    </form>
  );
}
