"use client";

import { ArrowUpRight } from "lucide-react";
import { SiteLogo } from "@/components/ui/site-logo";
import type { WebSourceItem } from "./web-sources-strip";

const MAX_CARDS = 3;
/** Tilt, then the offset of each card from the left edge, so they overlap like a hand of cards. */
const LAYOUT = [
  { r: "-5deg", x: "0px", y: "10px" },
  { r: "3deg", x: "88px", y: "34px" },
  { r: "-2deg", x: "176px", y: "6px" },
] as const;

function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** A steady colour per site, so the same site always looks the same. */
function hueOf(host: string) {
  let hash = 0;
  for (const char of host) hash = (hash * 31 + char.charCodeAt(0)) % 360;
  return hash;
}

/**
 * The top pages behind an answer, tilted and fanned out like a hand of cards.
 * Each card is a real link; it straightens and lifts when you point at it.
 */
export function SourceCardStack({ sources }: { sources: WebSourceItem[] }) {
  const cards = sources.slice(0, MAX_CARDS);
  if (cards.length === 0) return null;

  return (
    <div
      className="relative mb-1 h-[216px] w-full max-w-[23rem] select-none"
      role="list"
      aria-label="Pages used for this answer"
    >
      {cards.map((source, index) => {
        const host = hostOf(source.url) || source.source;
        const hue = hueOf(host);
        const layout = LAYOUT[index] ?? LAYOUT[LAYOUT.length - 1];
        return (
          <a
            key={source.url}
            role="listitem"
            href={source.url}
            target="_blank"
            rel="noreferrer"
            className="source-card absolute left-0 top-0 block w-[180px] overflow-hidden rounded-[14px] border border-border/70 bg-card shadow-lg shadow-slate-950/20 outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border-white/10"
            style={
              {
                "--card-r": layout.r,
                "--card-x": layout.x,
                "--card-y": layout.y,
                "--card-i": index,
                zIndex: index + 1,
              } as React.CSSProperties
            }
          >
            <div
              aria-hidden="true"
              className="flex h-[104px] items-center justify-center"
              style={{
                background: `linear-gradient(135deg, hsl(${hue} 58% 62%), hsl(${(hue + 48) % 360} 62% 42%))`,
              }}
            >
              <SiteLogo site={host} name={host} className="h-14 w-14 shadow-md" />
            </div>
            <div className="space-y-0.5 px-3 py-2.5">
              <p className="line-clamp-2 text-[13px] font-semibold leading-snug text-foreground">{source.title}</p>
              <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
                <span className="truncate">{host}</span>
                <ArrowUpRight className="h-3 w-3 shrink-0" />
              </p>
            </div>
          </a>
        );
      })}
    </div>
  );
}
