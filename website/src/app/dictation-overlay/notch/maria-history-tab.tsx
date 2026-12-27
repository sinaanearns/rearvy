"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, RefreshCw, Search, X } from "lucide-react";

import { formatActivityTime } from "@/lib/activity/activity-groups";
import { GlobeOrb } from "./globe-orb";
import { NotchShell } from "./notch-shell";
import styles from "./notch.module.css";
import { useMariaHistory } from "./use-maria-history";

const TILE = "flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px]";

/** Maria's turns carry her orb; the person's carry a plain "You" tile. */
function SpeakerIcon({ speaker }: { speaker: string }) {
  if (speaker === "you") {
    return <span className={`${TILE} bg-white/10 text-[10px] font-semibold text-white/80`}>You</span>;
  }
  return (
    <span className={TILE}>
      <GlobeOrb size={20} />
    </span>
  );
}

/**
 * Maria's history as a tab inside her notch: opened by double-clicking the notch, closed with the X, Escape,
 * a double-click again, or a click elsewhere. It is the conversation only (what was said, not the tools used),
 * searchable, newest first, and a row opens to show when it was said.
 */
export function MariaHistoryTab({ onClose }: { onClose: () => void }) {
  const { groups, query, setQuery, loading, error, reload, timeZone } = useMariaHistory(true);
  const [openId, setOpenId] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <NotchShell width={464}>
      <section
        aria-label="Maria history"
        className="flex flex-col"
        style={{ height: "min(440px, calc(100dvh - 120px))" }}
      >
        <div className="flex h-14 shrink-0 items-center gap-2 px-5">
          <GlobeOrb size={22} />
          <h2 className="min-w-0 flex-1 truncate px-1 text-[13px] font-medium text-white/90">History</h2>
          <button
            type="button"
            onClick={reload}
            aria-label="Refresh"
            title="Refresh"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/[0.07] text-white/70 transition hover:bg-white/15 hover:text-white focus-visible:outline-2 focus-visible:outline-white/60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close history"
            title="Close"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/[0.07] text-white/70 transition hover:bg-white/15 hover:text-white focus-visible:outline-2 focus-visible:outline-white/60"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        <div className="shrink-0 px-4 pb-2">
          <label className="flex h-9 items-center gap-2 rounded-full bg-[#0e0f12] px-3 ring-1 ring-white/10 focus-within:ring-white/30">
            <Search className="h-3.5 w-3.5 shrink-0 text-white/60" aria-hidden="true" />
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search"
              aria-label="Search Maria history"
              className="min-w-0 flex-1 bg-transparent text-[13px] text-white outline-none placeholder:text-white/50"
            />
          </label>
        </div>

        {error && (
          <p role="alert" className="mx-4 mb-2 flex items-center gap-2 rounded-xl bg-amber-400/10 px-2.5 py-1.5 text-[11.5px] text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            {error}
          </p>
        )}

        <div className={`min-h-0 flex-1 overflow-y-auto px-2 pb-4 ${styles.historyScroll}`}>
          {!loading && groups.length === 0 && !error && (
            <p className="px-3 pt-3 text-[12px] leading-5 text-white/50">
              {query ? "Nothing matches that search." : "Nothing yet. When you talk with Maria, your conversation shows up here."}
            </p>
          )}
          {groups.map((group) => (
            <div key={group.label + group.items[0]?.id} className="pb-1">
              <h3 className="px-3 pb-1 pt-3 text-[11px] font-semibold text-white/40">{group.label}</h3>
              <ul>
                {group.items.map((item) => {
                  const open = openId === item.id;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => setOpenId(open ? null : item.id)}
                        aria-expanded={open}
                        className="flex w-full items-start gap-2.5 rounded-xl px-3 py-1.5 text-left transition hover:bg-white/[0.06] focus-visible:outline-2 focus-visible:outline-white/50"
                      >
                        <SpeakerIcon speaker={item.source} />
                        <span className="min-w-0 flex-1">
                          <span className={`block text-[12.5px] leading-[18px] ${open ? "whitespace-pre-wrap break-words" : "truncate"} ${item.status === "failed" ? "text-amber-200" : "text-white"}`}>
                            {item.title}
                          </span>
                          {open && (
                            <span className="mt-0.5 block text-[11px] leading-4 text-white/50">
                              {formatActivityTime(item.created_at, timeZone)}
                            </span>
                          )}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </section>
    </NotchShell>
  );
}
