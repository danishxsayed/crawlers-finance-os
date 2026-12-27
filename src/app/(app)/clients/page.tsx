import Link from "next/link";
import { requireActor } from "@/lib/auth/context";
import { can } from "@/lib/permissions";
import { listClients } from "@/modules/clients/client.service";
import { stateName } from "@/lib/india/states";
import { EmptyState, LinkButton, Money, PageHeader, SearchBar, Table, td, tdRight, th, thRight } from "@/components/ui";

export const dynamic = "force-dynamic";

const TREATMENT = { REGISTERED: "Registered", UNREGISTERED: "Unregistered", EXPORT_LUT: "Export (LUT)", SEZ: "SEZ" } as const;

export default async function ClientsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const actor = await requireActor("client.view");
  const { q } = await searchParams;
  const clients = await listClients(actor, { q });
  const canManage = can(actor, "client.manage");

  return (
    <div>
      <PageHeader title="Clients" subtitle={`${clients.length} client${clients.length === 1 ? "" : "s"}`} actions={canManage && <LinkButton href="/clients/new">+ Add client</LinkButton>} />
      <SearchBar placeholder="Search name, company, GSTIN, email" defaultValue={q} />
      {clients.length === 0 ? (
        <EmptyState
          title={q ? "No clients match your search" : "No clients yet"}
          body={q ? undefined : "Add your first client to start creating projects and invoices."}
          action={!q && canManage && <LinkButton href="/clients/new">+ Add client</LinkButton>}
        />
      ) : (
        <Table>
          <thead>
            <tr>
              <th className={th}>Client</th>
              <th className={th}>Location</th>
              <th className={th}>GST</th>
              <th className={thRight}>Active projects</th>
              <th className={thRight}>Contract value</th>
            </tr>
          </thead>
          <tbody>
            {clients.map((c) => (
              <tr key={c.id} className="hover:bg-canvas/60">
                <td className={td}>
                  <Link href={`/clients/${c.id}`} className="font-medium hover:text-brand-ink">{c.clientName}</Link>
                  {c.companyName && <p className="text-xs text-ink-muted">{c.companyName}</p>}
                </td>
                <td className={td}>{c.country === "IN" ? stateName(c.stateCode) : c.country}</td>
                <td className={td}>
                  {TREATMENT[c.gstTreatment]}
                  {c.gstin && <p className="font-mono text-xs text-ink-muted">{c.gstin}</p>}
                </td>
                <td className={tdRight}>{c.activeProjects}</td>
                <td className={tdRight}><Money value={c.contractValue} /></td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}
