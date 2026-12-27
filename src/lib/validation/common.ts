import { BusinessError } from "@/lib/errors";
import { z } from "zod";
import { D } from "@/lib/financial/money";

/** Money typed by a person: "7,00,000" or "700000.50" -> "700000.50". Never a JS number. */
export const money = (opts: { allowZero?: boolean; allowNegative?: boolean } = {}) =>
  z
    .string()
    .trim()
    .transform((s) => s.replace(/[,₹\s]/g, ""))
    .refine((s) => /^-?\d{1,14}(\.\d{1,2})?$/.test(s), "Enter an amount like 150000 or 150000.50")
    .refine((s) => opts.allowNegative || !s.startsWith("-"), "Amount cannot be negative")
    .refine((s) => opts.allowZero || !D(s).isZero(), "Amount must be more than zero");

/** Missing (undefined/null) form fields are treated as empty strings. */
export const blank = <T extends z.ZodTypeAny>(schema: T) => z.preprocess((v) => (v === undefined || v === null ? "" : v), schema);

export const optionalMoney = blank(z
  .string()
  .trim()
  .transform((s) => s.replace(/[,₹\s]/g, ""))
  .refine((s) => s === "" || /^\d{1,14}(\.\d{1,2})?$/.test(s), "Enter an amount like 150000")
  .transform((s) => (s === "" ? null : s)));

export const dateString = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date")
  .transform((s) => new Date(s + "T00:00:00Z"));

export const optionalDate = blank(z
  .string()
  .trim()
  .transform((s) => (s === "" ? null : s))
  .refine((s) => s === null || /^\d{4}-\d{2}-\d{2}$/.test(s), "Pick a date")
  .transform((s) => (s === null ? null : new Date(s + "T00:00:00Z"))));

export const optionalText = (max = 2000) =>
  blank(
    z
      .string()
      .trim()
      .max(max)
      .transform((s) => (s === "" ? null : s)),
  );

/** First error message per field, for showing under inputs. */
export function fieldErrors(err: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of err.issues) {
    const key = issue.path.join(".");
    if (!out[key]) out[key] = issue.message;
  }
  return out;
}

export class ValidationError extends BusinessError {
  constructor(public fields: Record<string, string>) {
    super(Object.values(fields)[0] ?? "Please check the form");
  }
}

export function parse<T extends z.ZodTypeAny>(schema: T, data: unknown): z.output<T> {
  const r = schema.safeParse(data);
  if (!r.success) throw new ValidationError(fieldErrors(r.error));
  return r.data;
}
