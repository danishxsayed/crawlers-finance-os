import { cn } from "@/lib/utils/cn";

export function KpiCard(props: { label: string; value: string; hint: string; tone?: "positive" | "negative" | "pending" }) {
  return (
    <div className="rounded-lg border border-line border-t-2 border-t-brand bg-surface p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-ink-muted">{props.label}</p>
      <p
        className={cn(
          "mt-2 text-2xl font-semibold",
          props.tone === "positive" && "text-positive",
          props.tone === "negative" && "text-negative",
          props.tone === "pending" && "text-pending",
        )}
      >
        {props.value}
      </p>
      <p className="mt-1 text-xs text-ink-muted">{props.hint}</p>
    </div>
  );
}
