"use client";

import { useActionState } from "react";
import { inviteAction, type InviteState } from "./actions";
import { Field, FormError, SubmitButton } from "@/components/auth/ui";

function LinkBox({ state }: { state: InviteState }) {
  if (!state?.link) return null;
  return (
    <div className="space-y-2 rounded-md border border-positive/30 bg-positive/5 p-3 text-sm">
      <p>
        {state.purpose === "RESET" ? "Reset link" : "Invite link"} for <strong>{state.email}</strong> — send it on WhatsApp or
        email. Works once, expires in 72 hours.
      </p>
      <div className="flex gap-2">
        <input readOnly value={state.link} className="flex-1 rounded border border-line bg-surface px-2 py-1 font-mono text-xs" />
        <button type="button" onClick={() => navigator.clipboard?.writeText(state.link!)} className="rounded border border-line px-3 text-xs">
          Copy
        </button>
      </div>
    </div>
  );
}

export function InviteForm() {
  const [state, action] = useActionState<InviteState, FormData>(inviteAction, undefined);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="purpose" value="INVITE" />
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Name" name="name" required />
        <Field label="Email" name="email" type="email" required />
        <label className="block">
          <span className="text-sm font-medium">Role</span>
          <select name="role" className="mt-1 w-full rounded-md border border-line bg-surface px-3 py-2 text-sm">
            <option value="FINANCE_MANAGER">Finance Manager</option>
            <option value="ACCOUNTANT">Accountant</option>
          </select>
        </label>
      </div>
      <FormError message={state?.error} />
      <LinkBox state={state} />
      <div className="w-48"><SubmitButton>Create invite link</SubmitButton></div>
    </form>
  );
}

export function ResetButton({ email, name, role }: { email: string; name: string; role: string }) {
  const [state, action] = useActionState<InviteState, FormData>(inviteAction, undefined);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="purpose" value="RESET" />
      <input type="hidden" name="email" value={email} />
      <input type="hidden" name="name" value={name} />
      <input type="hidden" name="role" value={role} />
      {!state?.link && (
        <button className="text-xs text-brand-ink underline" type="submit">
          Reset password & authenticator
        </button>
      )}
      <FormError message={state?.error} />
      <LinkBox state={state} />
    </form>
  );
}
