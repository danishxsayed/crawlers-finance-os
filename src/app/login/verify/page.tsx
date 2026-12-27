import { redirect } from "next/navigation";
import { readPending } from "@/lib/auth/cookies";
import { AuthShell } from "@/components/auth/ui";
import { CodeForm } from "@/components/auth/forms";

export const dynamic = "force-dynamic";

export default async function VerifyPage() {
  const pending = await readPending();
  if (!pending || pending.stage !== "verify") redirect("/login");
  return (
    <AuthShell title="Two-step verification" subtitle="Open Google Authenticator and enter the code for Crawlers Finance OS">
      <CodeForm />
    </AuthShell>
  );
}
