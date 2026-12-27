import Link from "next/link";
import { requireActor } from "@/lib/auth/context";
import { can } from "@/lib/permissions";
import { listProjects } from "@/modules/projects/project.service";
import { ProjectRowMenu } from "@/components/projects/ProjectRowMenu";
import { cn } from "@/lib/utils/cn";
import { EmptyState, LinkButton, Money, PageHeader, SearchBar, StatusBadge, Table, td, tdRight, th, thRight } from "@/components/ui";

export const dynamic = "force-dynamic";

const TABS = [
  ["", "All"], ["ACTIVE", "Active"], ["DRAFT", "Draft"], ["ON_HOLD", "On hold"], ["COMPLETED", "Completed"], ["CANCELLED", "Cancelled"], ["ARCHIVED", "Archived"],
] as const;

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string }> }) {
  const actor = await requireActor("project.view");
  const { q, status } = await searchParams;
  const projects = await listProjects(actor, { q, status });
  const canManage = can(actor, "project.manage");
  const canInvoice = can(actor, "invoice.createDraft");

  return (
    <div>
      <PageHeader title="Projects" subtitle="Contract value, earned revenue and milestone progress" actions={canManage && <LinkButton href="/projects/new">+ New project</LinkButton>} />
      <div className="mb-3 flex flex-wrap gap-1">
        {TABS.map(([key, label]) => (
          <Link key={key} href={`/projects?${new URLSearchParams({ ...(key ? { status: key } : {}), ...(q ? { q } : {}) })}`}
            className={cn("rounded-full px-3 py-1 text-sm", (status ?? "") === key ? "bg-brand/10 font-medium text-brand-ink" : "text-ink-muted hover:bg-surface")}>
            {label}
          </Link>
        ))}
      </div>
      <SearchBar placeholder="Search project, code or client" defaultValue={q}>
        {status && <input type="hidden" name="status" value={status} />}
      </SearchBar>
      {projects.length === 0 ? (
        <EmptyState
          title={q || status ? "No projects match" : "No projects yet"}
          body={q || status ? undefined : "Create a project with its contract value and payment milestones."}
          action={!q && !status && canManage && <LinkButton href="/projects/new">+ New project</LinkButton>}
        />
      ) : (
        <Table>
          <thead>
            <tr>
              <th className={th}>Project</th>
              <th className={th}>Client</th>
              <th className={th}>Status</th>
              <th className={th}>Progress</th>
              <th className={thRight}>Contract value</th>
              <th className={thRight}>Earned</th>
              <th className={th + " w-10"}><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {projects.map((p) => (
              <tr key={p.id} className="hover:bg-canvas/60">
                <td className={td}>
                  <Link href={`/projects/${p.id}`} className="font-medium hover:text-brand-ink">{p.projectName}</Link>
                  <p className="text-xs text-ink-muted">{p.projectCode}{p.billingType === "MONTHLY" && " · Monthly"}</p>
                </td>
                <td className={td}>{p.client.clientName}</td>
                <td className={td}>
                  <StatusBadge status={p.status} />
                  {p.awaitingConfirmation > 0 && <p className="mt-1 text-xs text-pending">{p.awaitingConfirmation} to confirm</p>}
                </td>
                <td className={td}>
                  <div className="h-1.5 w-28 overflow-hidden rounded-full bg-line">
                    <div className="h-full rounded-full bg-brand" style={{ width: `${p.progress}%` }} />
                  </div>
                  <p className="mt-1 text-xs text-ink-muted">
                    {p.billingType === "MILESTONE" ? `${p.milestonesDone}/${p.milestonesTotal} milestones` : `${p.progress}% earned`}
                  </p>
                </td>
                <td className={tdRight}><Money value={p.revised} /></td>
                <td className={tdRight}><Money value={p.earned} /></td>
                <td className={td + " w-10 text-right"}>
                  <ProjectRowMenu id={p.id} name={p.projectName} status={p.status} archived={!!p.archivedAt} canManage={canManage} canInvoice={canInvoice} />
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}
