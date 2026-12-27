"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { MoreVertical } from "lucide-react";
import { CommandForm } from "./CommandForm";

/**
 * "⋮" quick actions on a project row (Projects list). Opens a small menu next
 * to the button; positioned with fixed coordinates so the table's scroll box
 * doesn't clip it.
 */
export function ProjectRowMenu(props: {
  id: string;
  name: string;
  status: string;
  archived: boolean;
  canManage: boolean;
  canInvoice: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; right: number }>({ right: 0 });
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== "Escape") return;
      if (e instanceof MouseEvent && (menu.current?.contains(e.target as Node) || btn.current?.contains(e.target as Node))) return;
      setOpen(false);
      setConfirming(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [open]);

  const toggle = () => {
    const r = btn.current!.getBoundingClientRect();
    const right = window.innerWidth - r.right;
    setPos(window.innerHeight - r.bottom < 260 ? { bottom: window.innerHeight - r.top + 4, right } : { top: r.bottom + 4, right });
    setOpen((o) => !o);
    setConfirming(false);
  };

  const item = "flex w-full items-center rounded px-3 py-2 text-left text-sm hover:bg-canvas";
  const { id, status, archived, canManage, canInvoice } = props;
  const live = !archived;
  return (
    <>
      <button ref={btn} type="button" onClick={toggle} aria-label={`Actions for ${props.name}`} aria-haspopup="menu" aria-expanded={open}
        className="rounded-md p-1.5 text-ink-muted hover:bg-canvas hover:text-ink">
        <MoreVertical className="h-4 w-4" />
      </button>
      {open && (
        <div ref={menu} role="menu" style={{ position: "fixed", ...pos }} className="z-50 w-56 rounded-lg border border-line bg-surface p-1 text-left shadow-lg">
          {confirming ? (
            <div className="p-2 text-sm">
              <p className="mb-2">Archive <strong>{props.name}</strong>? It&apos;s hidden from lists; invoices and reports stay.</p>
              <CommandForm command="archive" projectId={id} hidden={{ archive: "1" }}>
                <button className="rounded-md bg-brand px-3 py-1.5 text-sm font-medium text-white" onClick={() => setTimeout(() => setOpen(false), 50)}>Archive</button>
                <button type="button" onClick={() => setConfirming(false)} className="rounded-md border border-line px-3 py-1.5 text-sm">Cancel</button>
              </CommandForm>
            </div>
          ) : (
            <>
              <Link role="menuitem" href={`/projects/${id}`} className={item}>Open</Link>
              {canManage && live && status !== "CANCELLED" && <Link role="menuitem" href={`/projects/${id}/edit`} className={item}>{status === "DRAFT" ? "Edit draft" : "Edit details"}</Link>}
              {canInvoice && live && ["ACTIVE", "ON_HOLD", "COMPLETED"].includes(status) && <Link role="menuitem" href={`/invoices/new?projectId=${id}`} className={item}>New invoice</Link>}
              {canManage && live && status === "ACTIVE" && (
                <CommandForm command="status" projectId={id} hidden={{ to: "ON_HOLD" }} inline={false}>
                  <button role="menuitem" className={item} onClick={() => setTimeout(() => setOpen(false), 50)}>Put on hold</button>
                </CommandForm>
              )}
              {canManage && live && status === "ON_HOLD" && (
                <CommandForm command="status" projectId={id} hidden={{ to: "ACTIVE" }} inline={false}>
                  <button role="menuitem" className={item} onClick={() => setTimeout(() => setOpen(false), 50)}>Resume</button>
                </CommandForm>
              )}
              {canManage && <div className="my-1 border-t border-line" />}
              {canManage && live && (
                <button role="menuitem" type="button" className={item + " text-negative"} onClick={() => setConfirming(true)}>Archive…</button>
              )}
              {canManage && archived && (
                <CommandForm command="archive" projectId={id} hidden={{ archive: "0" }} inline={false}>
                  <button role="menuitem" className={item} onClick={() => setTimeout(() => setOpen(false), 50)}>Restore from archive</button>
                </CommandForm>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}
