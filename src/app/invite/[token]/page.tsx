import { AuthShell } from "@/components/auth/ui";
import { AcceptInviteForm } from "@/components/auth/forms";
import { findInvitation } from "@/modules/auth/auth.service";

export const dynamic = "force-dynamic";

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const inv = await findInvitation(token);
  if (!inv) {
    return (
      <AuthShell title="Link expired">
        <p className="text-sm text-ink-muted">This link has expired or was already used. Ask the founder for a new one.</p>
      </AuthShell>
    );
  }
  const isReset = inv.purpose === "RESET";
  return (
    <AuthShell
      title={isReset ? "Reset your login" : `Welcome, ${inv.name}`}
      subtitle={isReset ? "Choose a new password, then set up Google Authenticator again." : "Choose a password, then set up Google Authenticator."}
    >
      <AcceptInviteForm token={token} email={inv.email} />
    </AuthShell>
  );
}
