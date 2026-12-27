import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth/ui";
import { getActor } from "@/lib/auth/context";

export const dynamic = "force-dynamic";

/** Shown when someone opens a page their role can't use (e.g. an accountant on /team). */
export default async function NoAccess() {
  const actor = await getActor();
  if (!actor) redirect("/login");
  return (
    <AuthShell title="You don't have access to that page" subtitle="Your role doesn't include it. Ask the founder if you need it.">
      <Link href="/dashboard" className="block rounded-md bg-brand px-4 py-2 text-center text-sm font-medium text-white">Back to dashboard</Link>
    </AuthShell>
  );
}
