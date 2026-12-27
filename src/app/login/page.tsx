import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth/ui";
import { LoginForm } from "@/components/auth/forms";
import { isSetupComplete } from "@/modules/auth/auth.service";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (!(await isSetupComplete())) redirect("/setup");
  return (
    <AuthShell title="Sign in">
      <LoginForm />
    </AuthShell>
  );
}
