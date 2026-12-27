import Link from "next/link";
import { cn } from "@/lib/utils/cn";
import { formatMoney, type MoneyInput } from "@/lib/financial/money";

export function PageHeader({ title, subtitle, actions, back }: { title: React.ReactNode; subtitle?: React.ReactNode; actions?: React.ReactNode; back?: { href: string; label: string } }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        {back && (
          <Link href={back.href} className="mb-1 inline-block text-xs text-ink-muted hover:text-ink">
            ← {back.label}
          </Link>
        )}
        <h1 className="text-xl font-semibold">{title}</h1>
        {subtitle && <div className="mt-0.5 text-sm text-ink-muted">{subtitle}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ title, actions, children, className }: { title?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-lg border border-line bg-surface", className)}>
      {(title || actions) && (
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
          <h2 className="font-medium">{title}</h2>
          {actions}
        </div>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

export const buttonClass = {
  primary: "inline-flex items-center justify-center gap-1.5 rounded-md bg-brand px-3.5 py-2 text-sm font-medium text-white hover:bg-brand-ink disabled:opacity-60",
  secondary: "inline-flex items-center justify-center gap-1.5 rounded-md border border-line bg-surface px-3.5 py-2 text-sm font-medium text-ink hover:bg-canvas disabled:opacity-60",
  danger: "inline-flex items-center justify-center gap-1.5 rounded-md border border-negative/30 bg-surface px-3.5 py-2 text-sm font-medium text-negative hover:bg-negative/5 disabled:opacity-60",
  small: "inline-flex items-center whitespace-nowrap rounded border border-line bg-surface px-2 py-1 text-xs font-medium hover:bg-canvas disabled:opacity-60",
};

export function LinkButton({ href, children, variant = "primary" }: { href: string; children: React.ReactNode; variant?: "primary" | "secondary" }) {
  return (
    <Link href={href} className={buttonClass[variant]}>
      {children}
    </Link>
  );
}

const STATUS_STYLE: Record<string, string> = {
  DRAFT: "bg-canvas text-ink-muted border-line",
  ACTIVE: "bg-positive/10 text-positive border-positive/20",
  ON_HOLD: "bg-pending/10 text-pending border-pending/20",
  COMPLETED: "bg-brand/10 text-brand-ink border-brand/20",
  CANCELLED: "bg-negative/10 text-negative border-negative/20",
  PENDING: "bg-canvas text-ink-muted border-line",
  CONFIRMED: "bg-positive/10 text-positive border-positive/20",
  PENDING_APPROVAL: "bg-pending/10 text-pending border-pending/20",
  APPROVED: "bg-positive/10 text-positive border-positive/20",
  REJECTED: "bg-negative/10 text-negative border-negative/20",
  ISSUED: "bg-brand/10 text-brand-ink border-brand/20",
  PARTIALLY_PAID: "bg-pending/10 text-pending border-pending/20",
  PAID: "bg-positive/10 text-positive border-positive/20",
  OVERDUE: "bg-negative/10 text-negative border-negative/20",
};
const STATUS_LABEL: Record<string, string> = {
  ON_HOLD: "On hold",
  PENDING_APPROVAL: "Needs approval",
  COMPLETED: "Completed",
};

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  return (
    <span className={cn("inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium", STATUS_STYLE[status] ?? STATUS_STYLE.DRAFT)}>
      {label ?? STATUS_LABEL[status] ?? status.charAt(0) + status.slice(1).toLowerCase().replace(/_/g, " ")}
    </span>
  );
}

export function Money({ value, className, tone }: { value: MoneyInput; className?: string; tone?: "auto" }) {
  const s = formatMoney(value);
  const negative = s.startsWith("-");
  return <span className={cn("tabular-nums", tone === "auto" && negative && "text-negative", className)}>{s}</span>;
}

export function Stat({ label, value, hint, tone }: { label: string; value: React.ReactNode; hint?: string; tone?: "positive" | "negative" | "pending" }) {
  return (
    <div className="rounded-lg border border-line bg-surface p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-ink-muted">{label}</p>
      <p className={cn("mt-1.5 text-lg font-semibold tabular-nums", tone === "positive" && "text-positive", tone === "negative" && "text-negative", tone === "pending" && "text-pending")}>{value}</p>
      {hint && <p className="mt-0.5 text-xs text-ink-muted">{hint}</p>}
    </div>
  );
}

export function Table({ children, compact }: { children: React.ReactNode; compact?: boolean }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={compact ? "w-full text-sm" : "w-full min-w-[640px] text-sm"}>{children}</table>
    </div>
  );
}
export const th = "px-4 py-2.5 text-left text-xs font-medium uppercase tracking-wide text-ink-muted bg-canvas";
export const thRight = th + " text-right";
export const td = "px-4 py-3 border-t border-line align-top";
export const tdRight = td + " text-right tabular-nums";

export function EmptyState({ title, body, action }: { title: string; body?: string; action?: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-line bg-surface px-6 py-12 text-center">
      <p className="font-medium">{title}</p>
      {body && <p className="mx-auto mt-1 max-w-md text-sm text-ink-muted">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function SearchBar({ placeholder, defaultValue, children }: { placeholder: string; defaultValue?: string; children?: React.ReactNode }) {
  return (
    <form className="mb-4 flex flex-wrap items-center gap-2">
      <input
        name="q"
        defaultValue={defaultValue}
        placeholder={placeholder}
        className="w-full max-w-xs rounded-md border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-brand"
      />
      {children}
      <button className={buttonClass.secondary}>Search</button>
    </form>
  );
}

export function formatDate(d?: Date | null) {
  if (!d) return "—";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
}

export function todayISO() {
  return new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10); // IST date
}
