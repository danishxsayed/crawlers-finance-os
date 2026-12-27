"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import type { NavItem } from "./nav";
import { NavLinks } from "./Sidebar";

/** Slide-in menu for phones (the sidebar is hidden below the md breakpoint). */
export function MobileNav({ items }: { items: NavItem[] }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  useEffect(() => setOpen(false), [pathname]);
  return (
    <>
      <button aria-label="Open menu" onClick={() => setOpen(true)} className="rounded-md p-2 text-ink-muted hover:bg-canvas md:hidden">
        <Menu className="h-5 w-5" />
      </button>
      {open && (
        <div className="fixed inset-0 z-40 md:hidden" role="dialog" aria-modal="true">
          <div className="absolute inset-0 bg-ink/30" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-64 overflow-y-auto bg-surface shadow-xl">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <span className="text-[11px] font-semibold uppercase tracking-[0.2em] text-brand-ink">Finance OS</span>
              <button aria-label="Close menu" onClick={() => setOpen(false)} className="rounded-md p-1.5 text-ink-muted hover:bg-canvas">
                <X className="h-5 w-5" />
              </button>
            </div>
            <NavLinks items={items} />
          </div>
        </div>
      )}
    </>
  );
}
