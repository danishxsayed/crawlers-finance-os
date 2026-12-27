import { BusinessError } from "@/lib/errors";
import { ValidationError } from "@/lib/validation/common";

/** What every form action returns to the page. */
export type ActionState = {
  ok?: boolean;
  error?: string;
  fields?: Record<string, string>;
  values?: Record<string, string>;
  message?: string;
} | undefined;

/** Turns expected business errors into messages; anything else is re-thrown (500 + logs). */
export function toActionState(e: unknown, values?: Record<string, string>): ActionState {
  if (e instanceof ValidationError) {
    const fields = e.fields;
    const general = fields._;
    return { error: general ?? "Please fix the highlighted fields.", fields, values };
  }
  if (e instanceof BusinessError) return { error: e.message, values };
  throw e;
}

export function formValues(form: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of form.entries()) if (typeof v === "string" && !k.startsWith("$")) out[k] = v;
  return out;
}
