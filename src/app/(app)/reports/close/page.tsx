import { requireActor } from "@/lib/auth/context";
import { can } from "@/lib/permissions";
import { Card, PageHeader, StatusBadge, Table, formatDate, td, th } from "@/components/ui";
import { ActionForm } from "@/components/ui/ActionForm";
import { ConfirmButton } from "@/components/ui/form";
import { closeChecklist, listPeriods } from "@/modules/periods/periods";
import { periodCommand } from "./actions";

export const dynamic = "force-dynamic";
const ym = (d: Date) => d.toISOString().slice(0, 7);
const name = (d: Date) => d.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });

export default async function ClosePage() {
  const actor = await requireActor("report.viewAll");
  const periods = await listPeriods(actor.companyId);
  const nextToClose = [...periods].reverse().find((p) => p.status === "OPEN" && !p.isCurrent);
  const checklist = nextToClose ? await closeChecklist(actor.companyId, nextToClose.month) : [];
  const canClose = can(actor, "period.close");

  return (
    <div className="space-y-5">
      <PageHeader
        title="Month-end close"
        back={{ href: "/reports", label: "Reports" }}
        subtitle="Closing a month locks it: nothing dated in that month can be added or changed, so reports for it never move. Only the founder can close or reopen."
      />
      {nextToClose && (
        <Card title={`Before closing ${name(nextToClose.month)}`}>
          <ul className="space-y-2 text-sm">
            {checklist.map((c) => (
              <li key={c.key} className="flex items-center justify-between gap-3">
                <span>{c.label}{c.blocking && <span className="ml-1 text-xs text-ink-muted">(must be zero)</span>}</span>
                <span className={c.count === 0 ? "text-positive" : c.blocking ? "font-medium text-negative" : "font-medium text-pending"}>{c.count === 0 ? "✓ none" : `⚠ ${c.count}`}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-ink-muted">Warnings (orange) don&apos;t stop the close, but anything not done now will be counted in a later month.</p>
        </Card>
      )}
      <Card>
        <Table>
          <thead><tr><th className={th}>Month</th><th className={th}>Status</th><th className={th}>Last change</th><th className={th}></th></tr></thead>
          <tbody>
            {periods.map((p) => (
              <tr key={ym(p.month)}>
                <td className={td}>{name(p.month)}{p.isCurrent && <span className="ml-2 text-xs text-ink-muted">current</span>}</td>
                <td className={td}><StatusBadge status={p.status} label={p.status === "CLOSED" ? "Closed" : "Open"} /></td>
                <td className={td + " text-xs text-ink-muted"}>
                  {p.status === "CLOSED" ? `Closed ${formatDate(p.closedAt)} by ${p.closedBy ?? "—"}` : p.reopenedAt ? `Reopened ${formatDate(p.reopenedAt)} by ${p.reopenedBy ?? "—"}` : "—"}
                </td>
                <td className={td + " text-right"}>
                  {canClose && p.status === "OPEN" && !p.isCurrent && (
                    <ActionForm action={periodCommand} hidden={{ command: "close", month: ym(p.month) }}>
                      <ConfirmButton label="Close month" variant="small" confirmLabel="Close" question={`Lock ${name(p.month)}?`} />
                    </ActionForm>
                  )}
                  {canClose && p.status === "CLOSED" && (
                    <ActionForm action={periodCommand} hidden={{ command: "reopen", month: ym(p.month) }}>
                      <ConfirmButton label="Reopen" variant="small" confirmLabel="Reopen" question="Reason:">
                        <input name="reason" required className="w-36 rounded border border-line px-1.5 py-0.5 text-xs" />
                      </ConfirmButton>
                    </ActionForm>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
    </div>
  );
}
