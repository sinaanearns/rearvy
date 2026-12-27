"use client";

import { useState } from "react";
import { normalizeSignInSite } from "@/lib/chat/sign-in-request";
import { cn } from "@/lib/utils";

/**
 * The real logo of any website. If a site has none (or the lookup fails) it
 * falls back to its first letter, so a row is never blank.
 */
export function SiteLogo({ site, name, className }: { site: string; name?: string; className?: string }) {
  const domain = normalizeSignInSite(site);
  const [failed, setFailed] = useState(false);
  const label = (name || domain || site || "?").charAt(0).toUpperCase();

  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-white text-sm font-semibold text-slate-900 ring-1 ring-black/10",
        className
      )}
    >
      {domain && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element -- a tiny same-origin proxy image
        <img
          src={`/api/site-logo?domain=${encodeURIComponent(domain)}`}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className="h-full w-full object-contain p-[12%]"
        />
      ) : (
        label
      )}
    </span>
  );
}
