import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth/ui";
import { FirstRunForm } from "@/components/auth/forms";
import { isSetupComplete } from "@/modules/auth/auth.service";

export const dynamic = "force-dynamic";

export default async function FirstRunPage() {
  if (await isSetupComplete()) redirect("/login");
  return (
    <AuthShell title="First-time setup" subtitle="Create the founder account. This page disappears once it's done.">
      <FirstRunForm />
    </AuthShell>
  );
}
