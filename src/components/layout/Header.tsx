import Image from "next/image";
import { Bell, LogOut, Search } from "lucide-react";
import { QuickNewMenu } from "./QuickNewMenu";
import { logoutAction } from "@/app/login/actions";
import { MobileNav } from "./MobileNav";
import type { NavItem } from "./nav";
import { financialYearLabel } from "@/lib/financial/numbering";


export function Header({ userName, role, navItems }: { userName: string; role: string; navItems: NavItem[] }) {
  return (
    <header className="sticky top-0 z-10 flex h-14 items-center gap-3 border-b border-line bg-surface px-4 md:gap-4 md:px-6">
      <MobileNav items={navItems} />
      <Image src="/logo.png" alt="Crawlers Technologies" width={88} height={40} className="h-auto w-[88px] md:hidden" />
      <span className="hidden whitespace-nowrap rounded-md border border-line px-2.5 py-1 text-xs font-medium text-ink-muted sm:inline">
        FY {financialYearLabel(new Date())}
      </span>
      <form action="/search" className="relative hidden max-w-md flex-1 sm:block">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
        <input
          type="search"
          name="q"
          placeholder="Search invoices, clients, projects, payments…"
          className="w-full rounded-md border border-line bg-canvas py-1.5 pl-9 pr-3 text-sm outline-none focus:border-brand"
        />
      </form>
      <div className="ml-auto flex items-center gap-3">
        <QuickNewMenu />
        <button aria-label="Notifications" className="hidden rounded-md p-2 sm:block text-ink-muted hover:bg-canvas">
          <Bell className="h-4 w-4" />
        </button>
        <div className="hidden text-right sm:block">
          <p className="text-sm font-medium leading-tight">{userName}</p>
          <p className="text-xs text-ink-muted">{role.replace("_", " ").toLowerCase()}</p>
        </div>
        <form action={logoutAction}>
          <button aria-label="Sign out" title="Sign out" className="rounded-md p-2 text-ink-muted hover:bg-canvas hover:text-ink">
            <LogOut className="h-4 w-4" />
          </button>
        </form>
      </div>
    </header>
  );
}
