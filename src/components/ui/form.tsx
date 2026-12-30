"use client";

import { MoneyInput } from "./MoneyInput";

import { useFormStatus } from "react-dom";
import { useState } from "react";
import { cn } from "@/lib/utils/cn";
import { buttonClass } from "./index";

const inputCls =
  "mt-1 w-full rounded-md border bg-surface px-3 py-2 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/15 disabled:bg-canvas disabled:text-ink-muted";

export function TextField({
  label, name, error, hint, className, money, allowNegative, ...rest
}: React.InputHTMLAttributes<HTMLInputElement> & { label: string; name: string; error?: string; hint?: string; money?: boolean; allowNegative?: boolean }) {
  return (
    <label className={cn("block", className)}>
      <span className="text-sm font-medium">{label}{rest.required && <span className="text-brand-ink"> *</span>}</span>
      {money ? (
        <MoneyInput name={name} {...rest} allowNegative={allowNegative} aria-invalid={!!error} className={cn(inputCls, "tabular-nums", error ? "border-negative" : "border-line")} />
      ) : (
        <input name={name} {...rest} aria-invalid={!!error} className={cn(inputCls, error ? "border-negative" : "border-line")} />
      )}
      {error ? <span className="mt-1 block text-xs text-negative">{error}</span> : hint && <span className="mt-1 block text-xs text-ink-muted">{hint}</span>}
    </label>
  );
}

export function TextArea({ label, name, error, className, ...rest }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; name: string; error?: string }) {
  return (
    <label className={cn("block", className)}>
      <span className="text-sm font-medium">{label}</span>
      <textarea name={name} rows={3} {...rest} className={cn(inputCls, error ? "border-negative" : "border-line")} />
      {error && <span className="mt-1 block text-xs text-negative">{error}</span>}
    </label>
  );
}

export function SelectField({
  label, name, error, hint, options, className, ...rest
}: React.SelectHTMLAttributes<HTMLSelectElement> & { label: string; name: string; error?: string; hint?: string; options: { value: string; label: string }[] }) {
  return (
    <label className={cn("block", className)}>
      <span className="text-sm font-medium">{label}{rest.required && <span className="text-brand-ink"> *</span>}</span>
      <select name={name} {...rest} className={cn(inputCls, error ? "border-negative" : "border-line")}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
      {error ? <span className="mt-1 block text-xs text-negative">{error}</span> : hint && <span className="mt-1 block text-xs text-ink-muted">{hint}</span>}
    </label>
  );
}

export function Submit({ children, variant = "primary", className, disabled }: { children: React.ReactNode; variant?: keyof typeof buttonClass; className?: string; disabled?: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending || disabled} className={cn(buttonClass[variant], "disabled:opacity-50", className)}>
      {pending ? "Saving…" : children}
    </button>
  );
}

export function FormMessage({ error, message }: { error?: string; message?: string }) {
  if (error) return <p role="alert" className="rounded-md bg-negative/10 px-3 py-2 text-sm text-negative">{error}</p>;
  if (message) return <p role="status" className="rounded-md bg-positive/10 px-3 py-2 text-sm text-positive">{message}</p>;
  return null;
}

/** Two-step button for sensitive actions (PRD §16: confirmation dialogs). */
export function ConfirmButton({ label, confirmLabel = "Yes, continue", question, variant = "secondary", children }: {
  label: string; confirmLabel?: string; question: string; variant?: keyof typeof buttonClass; children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={buttonClass[variant]}>
        {label}
      </button>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2 rounded-md border border-pending/30 bg-pending/5 px-2 py-1.5">
      <span className="text-xs text-ink">{question}</span>
      {children}
      <Submit variant={variant === "danger" ? "danger" : "primary"} className="!px-2.5 !py-1 !text-xs">{confirmLabel}</Submit>
      <button type="button" onClick={() => setOpen(false)} className="text-xs text-ink-muted underline">Cancel</button>
    </span>
  );
}
