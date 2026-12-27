import { prisma } from "@/lib/db/prisma";
import { requireActor } from "@/lib/auth/context";
import { suggestProjectCode } from "@/modules/projects/project.service";
import { LinkButton, PageHeader, todayISO } from "@/components/ui";
import { ProjectForm } from "@/components/projects/ProjectForm";
import { agentOptions } from "@/modules/commissions/commission.service";

export const dynamic = "force-dynamic";

export default async function NewProjectPage({ searchParams }: { searchParams: Promise<{ clientId?: string }> }) {
  const actor = await requireActor("project.manage");
  const { clientId } = await searchParams;
  const [clients, members, code, agents] = await Promise.all([
    prisma.client.findMany({ where: { companyId: actor.companyId, isArchived: false }, select: { id: true, clientName: true }, orderBy: { clientName: "asc" } }),
    prisma.companyUser.findMany({ where: { companyId: actor.companyId, status: "ACTIVE" }, include: { user: true } }),
    suggestProjectCode(actor.companyId),
    agentOptions(actor),
  ]);
  return (
    <div>
      <PageHeader
        title="New project"
        subtitle="Saved as a draft. The founder activates it once the milestones add up."
        back={{ href: "/projects", label: "Projects" }}
        actions={clients.length === 0 && <LinkButton href="/clients/new">+ Add client first</LinkButton>}
      />
      <ProjectForm
        clients={clients}
        agents={agents}
        members={members.map((m) => ({ id: m.userId, name: m.user.name }))}
        initial={{ clientId: clientId ?? "", projectCode: code, startDate: todayISO() }}
      />
    </div>
  );
}
