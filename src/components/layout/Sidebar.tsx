"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowLeftRight, BarChart3, CheckCircle2, FileText, FolderKanban, IndianRupee,
  Handshake, LayoutDashboard, Receipt, Settings, UserCog, Users, type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils/cn";
import type { NavItem } from "./nav";

const ICONS: Record<string, LucideIcon> = {
  ArrowLeftRight, BarChart3, CheckCircle2, FileText, FolderKanban, IndianRupee,
  Handshake, LayoutDashboard, Receipt, Settings, UserCog, Users,
};

export function NavLinks({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  return (
    <nav className="flex-1 space-y-0.5 overflow-y-auto p-3">
      {items.map((item) => {
        const Icon = ICONS[item.icon];
        const active = pathname === item.href || pathname.startsWith(item.href + "/");
        return (
          <Link
            key={item.href}
            href={item.href}
            className={cn(
              "flex items-center gap-3 rounded-md px-3 py-2 text-sm",
              active ? "bg-brand/10 font-medium text-brand-ink" : "text-ink-muted hover:bg-canvas hover:text-ink",
            )}
          >
            {Icon && <Icon className="h-4 w-4" />}
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function Sidebar({ items }: { items: NavItem[] }) {
  return (
    <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-line bg-surface md:flex">
      <Link href="/dashboard" className="block border-b border-line px-5 py-4">
        <Image src="/logo.png" alt="Crawlers Technologies" width={150} height={68} priority className="h-auto w-[150px]" />
        <p className="mt-1.5 text-[11px] font-semibold uppercase tracking-[0.2em] text-brand-ink">Finance OS</p>
      </Link>
      <NavLinks items={items} />
    </aside>
  );
}
