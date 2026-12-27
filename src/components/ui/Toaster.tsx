"use client";

import { useEffect, useState } from "react";

type Toast = { id: number; text: string; kind: "ok" | "error" };

/** Shows short confirmations even when the button that triggered them disappears. */
export function toast(text: string, kind: "ok" | "error" = "ok") {
  window.dispatchEvent(new CustomEvent("cfo-toast", { detail: { text, kind } }));
}

export function Toaster() {
  const [items, setItems] = useState<Toast[]>([]);
  useEffect(() => {
    const on = (e: Event) => {
      const { text, kind } = (e as CustomEvent<{ text: string; kind: "ok" | "error" }>).detail;
      const id = Date.now() + Math.random();
      setItems((xs) => [...xs, { id, text, kind }]);
      setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), 4500);
    };
    window.addEventListener("cfo-toast", on);
    return () => window.removeEventListener("cfo-toast", on);
  }, []);
  return (
    <div aria-live="polite" className="pointer-events-none fixed bottom-4 right-4 z-50 flex flex-col gap-2">
      {items.map((t) => (
        <div
          key={t.id}
          role={t.kind === "error" ? "alert" : "status"}
          className={`pointer-events-auto max-w-sm rounded-md px-4 py-2.5 text-sm text-white shadow-lg ${t.kind === "error" ? "bg-negative" : "bg-ink"}`}
        >
          {t.text}
        </div>
      ))}
    </div>
  );
}
