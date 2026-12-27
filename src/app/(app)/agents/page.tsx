import Link from "next/link";
import { requireActor } from "@/lib/auth/context";
import { agentSummaries } from "@/modules/commissions/commission.service";
import { Card, EmptyState, Money, PageHeader, Stat, Table, td, tdRight, th, thRight } from "@/components/ui";
import { sum } from "@/lib/financial/money";
import { AgentForm } from "./AgentForm";

export const dynamic = "force-dynamic";

export default async function AgentsPage() {
  const actor = await requireActor("project.manage");
  const agents = await agentSummaries(actor);
  const t = (k: "commission" | "paid" | "waiting" | "available" | "remaining") => sum(agents.map((a) => a.totals[k]));
  return (
    <div className="space-y-6">
      <PageHeader
        title="Agents"
        subtitle="Middlemen who bring projects for a commission. Their commission is paid out of what the client pays, and is never shown to clients."
      />
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Total commission" value={<Money value={t("commission")} />} />
        <Stat label="Paid to agents" value={<Money value={t("paid")} />} />
        <Stat label="Can be paid now" value={<Money value={t("available")} />} hint="Client money already received" />
        <Stat label="Still to come" value={<Money value={t("remaining").minus(t("available"))} />} hint="Becomes due as clients pay" />
      </section>

      {agents.length === 0 ? (
        <EmptyState title="No agents yet" body="Add one below, or straight from a project's Middleman commission section." />
      ) : (
        agents.map((a) => (
          <Card key={a.id} title={a.name} actions={<span className="text-xs text-ink-muted">{[a.phone, a.email, a.pan && `PAN ${a.pan}`].filter(Boolean).join(" · ")}</span>}>
            {a.projects.length === 0 ? <p className="text-sm text-ink-muted">No projects yet.</p> : (
              <Table compact>
                <thead>
                  <tr><th className={th}>Project</th><th className={thRight}>Commission</th><th className={thRight}>Client paid</th><th className={thRight}>Paid to agent</th><th className={thRight}>Can pay now</th></tr>
                </thead>
                <tbody>
                  {a.projects.map((p) => (
                    <tr key={p.projectId}>
                      <td className={td}><Link href={`/projects/${p.projectId}`} className="font-medium hover:text-brand-ink">{p.projectName}</Link></td>
                      <td className={tdRight}><Money value={p.commission} /></td>
                      <td className={tdRight}>{p.paidPercent.toFixed(0)}%</td>
                      <td className={tdRight}><Money value={p.paid} />{p.waiting.gt(0) && <p className="text-xs text-pending">+ <Money value={p.waiting} /> waiting</p>}</td>
                      <td className={tdRight + (p.available.gt(0) ? " font-medium text-pending" : "")}><Money value={p.available} /></td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
            <details className="mt-3">
              <summary className="cursor-pointer text-xs text-brand-ink">Edit details</summary>
              <AgentForm agent={{ id: a.id, name: a.name, phone: a.phone ?? "", email: a.email ?? "", pan: a.pan ?? "", notes: a.notes ?? "" }} />
            </details>
          </Card>
        ))
      )}

      <Card title="Add agent" className="max-w-2xl">
        <AgentForm />
      </Card>
    </div>
  );
}
