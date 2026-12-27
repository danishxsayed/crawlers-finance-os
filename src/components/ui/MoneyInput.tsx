"use client";

import { forwardRef } from "react";
import { formatIndian } from "@/lib/utils/indian-number";

type Props = React.InputHTMLAttributes<HTMLInputElement> & { allowNegative?: boolean };

/**
 * A text input for rupee amounts that adds Indian commas as you type
 * (20000 → 20,000; 200000 → 2,00,000) and keeps the cursor in place.
 * Works controlled (value + onChange) or uncontrolled (defaultValue).
 * The form submits the value with commas; the server strips them.
 */
export const MoneyInput = forwardRef<HTMLInputElement, Props>(function MoneyInput({ allowNegative, onChange, value, defaultValue, ...rest }, ref) {
  return (
    <input
      ref={ref}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      {...rest}
      {...(value !== undefined ? { value: formatIndian(String(value), allowNegative) } : {})}
      {...(defaultValue !== undefined ? { defaultValue: formatIndian(String(defaultValue), allowNegative) } : {})}
      onChange={(e) => {
        const el = e.target;
        const raw = el.value;
        const caret = el.selectionStart ?? raw.length;
        // how many digits/dots/minus are left of the cursor — the cursor goes back after the same count
        const keep = raw.slice(0, caret).replace(/[^\d.\-]/g, "").length;
        const formatted = formatIndian(raw, allowNegative);
        if (formatted !== raw) {
          el.value = formatted;
          let pos = 0;
          let seen = 0;
          while (pos < formatted.length && seen < keep) {
            if (/[\d.\-]/.test(formatted[pos])) seen++;
            pos++;
          }
          try {
            el.setSelectionRange(pos, pos);
          } catch {
            /* some input types don't support selection */
          }
        }
        onChange?.(e);
      }}
    />
  );
});
