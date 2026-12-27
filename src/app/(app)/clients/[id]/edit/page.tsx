import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/context";
import { getClient } from "@/modules/clients/client.service";
import { PageHeader } from "@/components/ui";
import { ClientForm } from "@/components/clients/ClientForm";

export default async function EditClientPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor("client.manage");
  const { id } = await params;
  const data = await getClient(actor, id);
  if (!data) notFound();
  const c = data.client;
  const initial: Record<string, string> = {
    id: c.id, clientName: c.clientName, companyName: c.companyName ?? "", email: c.email ?? "", phone: c.phone ?? "",
    clientType: c.clientType, country: c.country, gstTreatment: c.gstTreatment, stateCode: c.stateCode ?? "",
    gstin: c.gstin ?? "", billingAddress: c.billingAddress ?? "", notes: c.notes ?? "",
  };
  return (
    <div>
      <PageHeader title={`Edit ${c.clientName}`} back={{ href: `/clients/${c.id}`, label: c.clientName }} />
      <ClientForm initial={initial} />
    </div>
  );
}
