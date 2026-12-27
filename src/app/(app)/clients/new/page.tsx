import { requireActor } from "@/lib/auth/context";
import { PageHeader } from "@/components/ui";
import { ClientForm } from "@/components/clients/ClientForm";

export default async function NewClientPage() {
  await requireActor("client.manage");
  return (
    <div>
      <PageHeader title="Add client" back={{ href: "/clients", label: "Clients" }} />
      <ClientForm />
    </div>
  );
}
