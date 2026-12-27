"use client";

import { useActionState, useState } from "react";
import {
  acceptInviteAction, confirmSetupAction, finishSetupAction, loginAction, setupAction, verifyAction, type FormState,
} from "@/app/login/actions";
import { Field, FormError, SubmitButton } from "./ui";

export function LoginForm() {
  const [state, action] = useActionState<FormState, FormData>(loginAction, undefined);
  return (
    <form action={action} className="space-y-4">
      <Field label="Email" name="email" type="email" autoComplete="username" required defaultValue={state?.email} key={state?.email} autoFocus={!state?.email} />
      <Field label="Password" name="password" type="password" autoComplete="current-password" required autoFocus={!!state?.email} />
      <FormError message={state?.error} />
      <SubmitButton>Continue</SubmitButton>
      <p className="text-center text-xs text-ink-muted">Forgot your password? Ask the founder for a reset link.</p>
    </form>
  );
}

export function CodeForm() {
  const [state, action] = useActionState<FormState, FormData>(verifyAction, undefined);
  const [recovery, setRecovery] = useState(false);
  return (
    <form action={action} className="space-y-4">
      {recovery ? (
        <Field label="Recovery code" name="code" placeholder="XXXX-XXXX" autoComplete="off" required autoFocus />
      ) : (
        <Field
          label="6-digit code"
          name="code"
          inputMode="numeric"
          pattern="[0-9 ]{6,7}"
          maxLength={7}
          autoComplete="one-time-code"
          placeholder="123 456"
          className="text-center text-lg tracking-[0.3em]"
          required
          autoFocus
        />
      )}
      <FormError message={state?.error} />
      <SubmitButton>Verify</SubmitButton>
      <button type="button" onClick={() => setRecovery(!recovery)} className="w-full text-center text-xs text-brand-ink underline">
        {recovery ? "Use the code from Google Authenticator" : "Lost your phone? Use a recovery code"}
      </button>
    </form>
  );
}

export function TotpSetupForm({ qrDataUrl, secret }: { qrDataUrl: string; secret: string }) {
  const [state, action] = useActionState<FormState, FormData>(confirmSetupAction, undefined);

  if (state?.codes) {
    return (
      <div className="space-y-4">
        <p className="text-sm">
          <strong>Save these recovery codes</strong> somewhere safe (print them or keep them in a password manager). Each one
          works once if you lose your phone. They won&apos;t be shown again.
        </p>
        <ul className="grid grid-cols-2 gap-2 rounded-md bg-canvas p-3 font-mono text-sm">
          {state.codes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        <button
          type="button"
          onClick={() => navigator.clipboard?.writeText(state.codes!.join("\n"))}
          className="w-full rounded-md border border-line px-4 py-2 text-sm"
        >
          Copy codes
        </button>
        <form action={finishSetupAction}>
          <SubmitButton>I&apos;ve saved them — continue</SubmitButton>
        </form>
      </div>
    );
  }

  return (
    <form action={action} className="space-y-4">
      <ol className="list-decimal space-y-1 pl-5 text-sm text-ink-muted">
        <li>Install <strong className="text-ink">Google Authenticator</strong> on your phone.</li>
        <li>Tap <strong className="text-ink">+</strong> → <strong className="text-ink">Scan a QR code</strong>.</li>
        <li>Enter the 6-digit code it shows.</li>
      </ol>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={qrDataUrl} alt="QR code for Google Authenticator" width={192} height={192} className="mx-auto rounded-md border border-line" />
      <details className="text-xs text-ink-muted">
        <summary className="cursor-pointer">Can&apos;t scan? Enter this key instead</summary>
        <code className="mt-2 block break-all rounded bg-canvas p-2 text-ink">{secret}</code>
      </details>
      <Field
        label="6-digit code"
        name="code"
        inputMode="numeric"
        maxLength={7}
        autoComplete="one-time-code"
        placeholder="123 456"
        className="text-center text-lg tracking-[0.3em]"
        required
      />
      <FormError message={state?.error} />
      <SubmitButton>Turn on two-step login</SubmitButton>
    </form>
  );
}

export function FirstRunForm() {
  const [state, action] = useActionState<FormState, FormData>(setupAction, undefined);
  return (
    <form action={action} className="space-y-4">
      <Field label="Setup token" name="setupToken" type="password" required hint="The SETUP_TOKEN value from the server's .env file" />
      <Field label="Your name" name="name" required autoComplete="name" defaultValue={state?.name} key={"n" + state?.name} />
      <Field label="Email" name="email" type="email" required autoComplete="username" defaultValue={state?.email} key={"e" + state?.email} />
      <Field label="Password" name="password" type="password" required autoComplete="new-password" hint="10+ characters, mix of letters, numbers and symbols" />
      <Field label="Confirm password" name="confirm" type="password" required autoComplete="new-password" />
      <FormError message={state?.error} />
      <SubmitButton>Create founder account</SubmitButton>
    </form>
  );
}

export function AcceptInviteForm({ token, email }: { token: string; email: string }) {
  const [state, action] = useActionState<FormState, FormData>(acceptInviteAction, undefined);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      <Field label="Email" value={email} readOnly disabled autoComplete="username" />
      <Field label="New password" name="password" type="password" required autoComplete="new-password" hint="10+ characters, mix of letters, numbers and symbols" />
      <Field label="Confirm password" name="confirm" type="password" required autoComplete="new-password" />
      <FormError message={state?.error} />
      <SubmitButton>Set password</SubmitButton>
    </form>
  );
}
