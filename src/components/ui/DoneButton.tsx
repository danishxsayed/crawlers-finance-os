"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { buttonClass } from "@/components/ui";

/**
 * Download a document, then "Done".
 * Done closes the tab when this page was opened in its own tab (e.g. from a link
 * or a new window); otherwise it goes back to the list it came from.
 */
export function DownloadDone({ href, label, backHref }: { href: string; label: string; backHref: string }) {
  const router = useRouter();
  const [downloaded, setDownloaded] = useState(false);
  const [ownTab, setOwnTab] = useState(false);
  useEffect(() => setOwnTab(!!window.opener || window.history.length <= 1), []);
  const done = () => {
    if (ownTab) {
      window.close();
      // Browsers refuse to close tabs they didn't open; fall back to navigating.
      setTimeout(() => router.push(backHref), 150);
    } else router.push(backHref);
  };
  return (
    <span className="inline-flex items-center gap-2">
      <a className={downloaded ? buttonClass.secondary : buttonClass.primary} href={href} onClick={() => setDownloaded(true)}>{label}</a>
      <button type="button" onClick={done} className={downloaded ? buttonClass.primary : buttonClass.secondary}>
        {downloaded ? "✓ Done" : "Done"}
      </button>
    </span>
  );
}
