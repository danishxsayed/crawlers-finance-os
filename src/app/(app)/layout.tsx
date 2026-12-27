import { requireActor } from "@/lib/auth/context";
import { can } from "@/lib/permissions";
import { NAV } from "@/components/layout/nav";
import { Sidebar } from "@/components/layout/Sidebar";
import { Header } from "@/components/layout/Header";
import { Toaster } from "@/components/ui/Toaster";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const actor = await requireActor();
  const items = NAV.filter((i) => can(actor, i.permission));
  return (
    <div className="flex min-h-screen">
      <Sidebar items={items} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Header userName={actor.name} role={actor.role} navItems={items} />
        <main className="flex-1 p-4 md:p-6">{children}</main>
      </div>
      <Toaster />
    </div>
  );
}
