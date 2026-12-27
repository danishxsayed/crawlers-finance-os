"use client";

import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { useState } from "react";

const PERIODS = [
  ["this_month", "This month"],
  ["prev_month", "Previous month"],
  ["this_fy", "This financial year"],
  ["prev_fy", "Previous financial year"],
  ["custom", "Custom range"],
] as const;

/** One row of filters above the charts (PRD §4.4). Lives in the URL so it can be shared. */
export function PeriodFilter({ value, from, to }: { value: string; from?: string; to?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [p, setP] = useState(value);
  const go = (patch: Record<string, string | undefined>) => {
    const q = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) (v ? q.set(k, v) : q.delete(k));
    router.push(`${pathname}?${q.toString()}`);
  };
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        go({ p: "custom", from: String(fd.get("from") ?? ""), to: String(fd.get("to") ?? "") });
      }}
    >
      <select
        aria-label="Period"
        value={p}
        onChange={(e) => {
          setP(e.target.value);
          if (e.target.value !== "custom") go({ p: e.target.value, from: undefined, to: undefined });
        }}
        className="rounded-md border border-line bg-surface px-3 py-1.5 text-sm"
      >
        {PERIODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
      {p === "custom" && (
        <>
          <input type="date" name="from" defaultValue={from} aria-label="From" required className="rounded-md border border-line bg-surface px-2 py-1.5 text-sm" />
          <input type="date" name="to" defaultValue={to} aria-label="To" required className="rounded-md border border-line bg-surface px-2 py-1.5 text-sm" />
          <button className="rounded-md border border-line bg-surface px-3 py-1.5 text-sm">Apply</button>
        </>
      )}
    </form>
  );
}
