"use client";

import { useEffect, useRef, useState } from "react";
import { dailyAiUsagePercent, type DailyAiUsageState } from "@/lib/chat/daily-ai-usage";

/** A small remaining-allowance ring beside Maria's existing controls. Unknown is never shown as full. */
export function MariaUsageRing({ state, onRefresh }: {
  state: DailyAiUsageState;
  onRefresh: () => void;
  timeZone?: string;
}) {
  const [open, setOpen] = useState(false);
  const usage = state.status === "ready" ? state.usage : null;
  const deadline = useRef<number | null>(null);
  const refresh = useRef(onRefresh);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  useEffect(() => { refresh.current = onRefresh; }, [onRefresh]);
  useEffect(() => {
    // Anchor to the server's remaining duration. A wrong desktop date must not
    // change the countdown, and leaving the ring must not restart it.
    deadline.current = usage && usage.resetAt !== null
      ? performance.now() + usage.resetAt - usage.measuredAt : null;
  }, [usage]);
  useEffect(() => {
    if (!open || !usage || usage.resetAt === null) return;
    let refreshed = false;
    const tick = () => {
      const seconds = Math.max(0, Math.ceil(((deadline.current ?? performance.now()) - performance.now()) / 1000));
      setSecondsLeft(seconds);
      if (seconds === 0 && !refreshed) {
        refreshed = true;
        refresh.current();
      }
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [open, usage]);
  const countdown = secondsLeft === null ? "Checking reset time…" : secondsLeft === 0 ? "Refreshing allowance…" :
    `Resets in ${Math.floor(secondsLeft / 3600)}h ${String(Math.floor(secondsLeft % 3600 / 60)).padStart(2, "0")}m ${String(secondsLeft % 60).padStart(2, "0")}s`;
  const percent = usage ? dailyAiUsagePercent(usage) : null;
  const label = percent !== null ? `${percent}% of daily AI allowance left` :
    usage?.status === "tracked" ? `${usage.used.toLocaleString("en-US")} AI ${usage.used === 1 ? "request" : "requests"} today` :
    state.status === "signed-out" ? "Sign in to see daily AI usage" :
    state.status === "loading" ? "Checking daily AI usage" :
    usage?.status === "unmetered" ? "Daily AI allowance is not enabled" : "Daily AI usage unavailable";
  const amount = usage?.status === "limited" && usage.unit === "tokens"
    ? `${usage.remaining.toLocaleString("en-US")} of ${usage.limit.toLocaleString("en-US")} ${usage.unit} left today`
    : null;
  const showCountdown = open && usage && usage.resetAt !== null;
  const reveal = () => { setOpen(true); onRefresh(); };

  return (
    <button
      type="button"
      aria-label={showCountdown ? `${label}. ${amount ? amount + ". " : ""}${countdown}` : amount ? `${label}. ${amount}` : label}
      title={amount ?? label}
      aria-busy={state.status === "loading"}
      onClick={(event) => { event.preventDefault(); reveal(); }}
      onPointerEnter={reveal}
      onPointerLeave={() => setOpen(false)}
      onFocus={reveal}
      onBlur={() => setOpen(false)}
      onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}
      className={`inline-flex h-9 ${showCountdown ? "w-12" : "w-6"} shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-white/60`}
    >
      <svg width={showCountdown ? 48 : 20} height={showCountdown ? 48 : 20} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0 overflow-visible">
        <circle cx="12" cy="12" r="9" fill="none" stroke="rgba(255,255,255,.18)" strokeWidth="2.5" />
        {percent !== null && <circle
          cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2.5"
          pathLength="100" strokeDasharray={`${percent} 100`} transform="rotate(-90 12 12)"
          className="text-emerald-400"
        />}
        {percent === null && <text x="12" y="15.5" textAnchor="middle" fontSize="10" fill="rgba(255,255,255,.6)">
          {usage?.status === "tracked" ? (usage.used < 100 ? usage.used : "99+") : state.status === "loading" ? "…" : "?"}
        </text>}
        {showCountdown && <text data-usage-countdown x="12" textAnchor="middle" fontSize="4.5" fill="currentColor" className="text-emerald-400">
          {secondsLeft === null || secondsLeft === 0
            ? <tspan x="12" y="14">…</tspan>
            : <>
              <tspan x="12" y="8">{Math.floor(secondsLeft / 3600)}h</tspan>
              <tspan x="12" y="13">{String(Math.floor(secondsLeft % 3600 / 60)).padStart(2, "0")}m</tspan>
              <tspan x="12" y="18">{String(secondsLeft % 60).padStart(2, "0")}s</tspan>
            </>}
        </text>}
      </svg>
    </button>
  );
}
