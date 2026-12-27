"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";

const QUICK_ACTIONS = [
  { href: "/invoices/new", label: "Create invoice" },
  { href: "/payments/new", label: "Record payment" },
  { href: "/expenses/new", label: "Add expense" },
  { href: "/projects/new", label: "Create project" },
  { href: "/clients/new", label: "Add client" },
];

/** "+ New" menu in the header. Closes on a click outside, Escape, choosing an item, or changing page. */
export function QuickNewMenu() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const pathname = usePathname();

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("touchstart", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("touchstart", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}
        className="flex items-center gap-1.5 rounded-md bg-brand px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-ink">
        <Plus className="h-4 w-4" /> New
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-30 mt-2 w-48 rounded-md border border-line bg-surface py-1 shadow-lg">
          {QUICK_ACTIONS.map((a) => (
            <Link key={a.href} role="menuitem" href={a.href} onClick={() => setOpen(false)} className="block px-3 py-2 text-sm hover:bg-canvas">
              {a.label}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
