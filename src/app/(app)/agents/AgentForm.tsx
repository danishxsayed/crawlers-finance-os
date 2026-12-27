"use client";

import { useActionState } from "react";
import { agentCommand } from "../projects/actions";
import type { ActionState } from "@/lib/actions/result";
import { FormMessage, Submit, TextField } from "@/components/ui/form";

export function AgentForm({ agent }: { agent?: { id: string; name: string; phone: string; email: string; pan: string; notes: string } }) {
  const [state, action] = useActionState<ActionState, FormData>(agentCommand, undefined);
  const v = { ...agent, ...state?.values };
  const f = state?.fields ?? {};
  return (
    <form action={action} className="mt-2 space-y-3" key={state?.ok ? "saved" : "editing"}>
      {agent && <input type="hidden" name="agentId" value={agent.id} />}
      <FormMessage error={state?.error} message={state?.ok ? state.message : undefined} />
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Name" name="name" defaultValue={state?.ok && !agent ? "" : v.name} error={f.name} required />
        <TextField label="Phone" name="phone" defaultValue={state?.ok && !agent ? "" : v.phone} error={f.phone} />
        <TextField label="Email" name="email" defaultValue={state?.ok && !agent ? "" : v.email} error={f.email} />
        <TextField label="PAN (for TDS)" name="pan" defaultValue={state?.ok && !agent ? "" : v.pan} error={f.pan} />
      </div>
      <TextField label="Notes" name="notes" defaultValue={state?.ok && !agent ? "" : v.notes} error={f.notes} />
      <Submit variant="small">{agent ? "Save" : "Add agent"}</Submit>
    </form>
  );
}
