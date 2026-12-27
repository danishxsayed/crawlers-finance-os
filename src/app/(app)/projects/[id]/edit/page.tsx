import { notFound } from "next/navigation";
import { prisma } from "@/lib/db/prisma";
import { requireActor } from "@/lib/auth/context";
import { getProject } from "@/modules/projects/project.service";
import { PageHeader } from "@/components/ui";
import { ProjectForm } from "@/components/projects/ProjectForm";
import { DetailsForm } from "@/components/projects/DetailsForm";
import { agentOptions, commissionFormValues } from "@/modules/commissions/commission.service";

export const dynamic = "force-dynamic";
const iso = (d?: Date | null) => (d ? d.toISOString().slice(0, 10) : "");
const s = (x: { toString(): string } | null | undefined) => (x == null ? "" : x.toString());

export default async function EditProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor("project.manage");
  const { id } = await params;
  const data = await getProject(actor, id);
  if (!data) notFound();
  const { project: p, members } = data;
  const memberOptions = members.map((m) => ({ id: m.userId, name: m.user.name }));
  const back = { href: `/projects/${p.id}`, label: p.projectName };

  if (p.status !== "DRAFT") {
    return (
      <div>
        <PageHeader title="Edit project details" subtitle="Money and milestones can only change through a variation once a project is active." back={back} />
        <DetailsForm
          members={memberOptions}
          initial={{ id: p.id, projectName: p.projectName, description: p.description ?? "", expectedCompletionDate: iso(p.expectedCompletionDate), projectManagerId: p.projectManagerId ?? "", internalNotes: p.internalNotes ?? "" }}
        />
      </div>
    );
  }

  const [clients, agents, commission] = await Promise.all([
    prisma.client.findMany({ where: { companyId: actor.companyId }, select: { id: true, clientName: true }, orderBy: { clientName: "asc" } }),
    agentOptions(actor),
    commissionFormValues(actor, p.id),
  ]);
  return (
    <div>
      <PageHeader title="Edit draft project" back={back} />
      <ProjectForm
        clients={clients}
        members={memberOptions}
        agents={agents}
        initialCommission={commission}
        initial={{
          id: p.id, clientId: p.clientId, projectCode: p.projectCode, projectName: p.projectName, projectType: p.projectType, billingType: p.billingType,
          contractValue: s(p.contractValue), monthlyFee: s(p.monthlyFee), startDate: iso(p.startDate), expectedCompletionDate: iso(p.expectedCompletionDate),
          projectManagerId: p.projectManagerId ?? "", estimatedDevCost: s(p.estimatedDevCost), estimatedContractorCost: s(p.estimatedContractorCost),
          estimatedOtherCost: s(p.estimatedOtherCost), description: p.description ?? "", internalNotes: p.internalNotes ?? "",
        }}
        initialMilestones={p.milestones.map((m) => ({
          milestoneName: m.milestoneName, unit: m.percentage ? "PERCENT" : "AMOUNT", amount: m.amount.toString(),
          percentage: m.percentage ? String(Number(m.percentage.toString())) : "", dueDate: iso(m.dueDate), isBillingOnly: m.isBillingOnly, isFinal: m.isFinal,
        }))}
      />
    </div>
  );
}
