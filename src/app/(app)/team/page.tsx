import { prisma } from "@/lib/db/prisma";
import { requireActor } from "@/lib/auth/context";
import { InviteForm, ResetButton } from "./TeamForms";

export const dynamic = "force-dynamic";

const ROLE_LABEL = { FOUNDER: "Founder", FINANCE_MANAGER: "Finance Manager", ACCOUNTANT: "Accountant" } as const;

export default async function TeamPage() {
  const actor = await requireActor("team.manage");
  const [members, invites] = await Promise.all([
    prisma.companyUser.findMany({ where: { companyId: actor.companyId }, include: { user: true }, orderBy: { createdAt: "asc" } }),
    prisma.invitation.findMany({
      where: { companyId: actor.companyId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
    }),
  ]);

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold">Team</h1>
        <p className="text-sm text-ink-muted">Everyone signs in with a password and a Google Authenticator code.</p>
      </div>

      <section className="rounded-lg border border-line bg-surface p-5">
        <h2 className="mb-3 font-medium">Invite someone</h2>
        <InviteForm />
      </section>

      <section className="overflow-hidden rounded-lg border border-line bg-surface">
        <table className="w-full text-sm">
          <thead className="bg-canvas text-left text-xs uppercase tracking-wide text-ink-muted">
            <tr>
              <th className="px-4 py-2">Name</th>
              <th className="px-4 py-2">Role</th>
              <th className="px-4 py-2">Authenticator</th>
              <th className="px-4 py-2">Last sign-in</th>
              <th className="px-4 py-2" />
            </tr>
          </thead>
          <tbody>
            {members.map((m) => (
              <tr key={m.id} className="border-t border-line align-top">
                <td className="px-4 py-3">
                  <p className="font-medium">{m.user.name}</p>
                  <p className="text-xs text-ink-muted">{m.user.email}</p>
                </td>
                <td className="px-4 py-3">{ROLE_LABEL[m.role]}</td>
                <td className="px-4 py-3">
                  {m.user.totpEnabledAt ? <span className="text-positive">On</span> : <span className="text-pending">Not set up</span>}
                </td>
                <td className="px-4 py-3 text-ink-muted">{m.user.lastLoginAt?.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) ?? "—"}</td>
                <td className="px-4 py-3">
                  {m.userId !== actor.userId && <ResetButton email={m.user.email} name={m.user.name} role={m.role} />}
                </td>
              </tr>
            ))}
            {invites.map((i) => (
              <tr key={i.id} className="border-t border-line text-ink-muted">
                <td className="px-4 py-3">
                  {i.name}
                  <p className="text-xs">{i.email}</p>
                </td>
                <td className="px-4 py-3">{ROLE_LABEL[i.role]}</td>
                <td className="px-4 py-3 text-pending" colSpan={3}>
                  {i.purpose === "RESET" ? "Reset link sent" : "Invited"} · expires {i.expiresAt.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
