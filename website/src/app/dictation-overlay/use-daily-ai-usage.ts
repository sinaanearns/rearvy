"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getCurrentUser, getIdToken } from "@/lib/firebase/auth";
import { dailyAiUsageRefreshDelay, loadDailyAiUsage } from "@/lib/chat/daily-ai-usage-client";
import type { DailyAiUsage, DailyAiUsageState } from "@/lib/chat/daily-ai-usage";

type OwnedState = { userId: string | null; state: DailyAiUsageState };
const INITIAL: OwnedState = { userId: null, state: { status: "signed-out" } };

/** One poller per dock. Account changes and failed reads never show the previous account's balance. */
export function useDailyAiUsage(userId: string | null) {
  const [owned, setOwned] = useState<OwnedState>(INITIAL);
  const refreshRef = useRef<(afterCurrent?: boolean) => Promise<DailyAiUsage | null>>(async () => null);

  useEffect(() => {
    if (!userId) {
      refreshRef.current = async () => null;
      setOwned(INITIAL);
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pending: Promise<DailyAiUsage | null> | null = null;
    let controller: AbortController | undefined;
    let retryDelay = 60_000;
    let expiresAt: number | null = null;
    const publish = (state: DailyAiUsageState) => {
      if (!cancelled && getCurrentUser()?.uid === userId) setOwned({ userId, state });
    };
    const refresh = (afterCurrent = false): Promise<DailyAiUsage | null> => {
      if (cancelled) return Promise.resolve(null);
      // Timers may be suspended while the desktop sleeps. Invalidate on resume
      // before awaiting credentials or a slow network response.
      if (expiresAt !== null && performance.now() >= expiresAt) publish({ status: "loading" });
      if (pending) return afterCurrent ? pending.then(() => refresh()) : pending;
      clearTimeout(timer);
      controller = new AbortController();
      // Stop a hung connection without keeping the overlay or account alive indefinitely.
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]);
      const startedAt = performance.now();
      pending = (async () => {
        let delay = retryDelay;
        let resetsBeforePoll = false;
        try {
          const usage = await loadDailyAiUsage({
            userId, signal,
            getCurrentUserId: () => getCurrentUser()?.uid ?? null,
            getHeaders: async () => {
              const token = await getIdToken();
              if (!token) throw new Error("Sign in again to check your AI usage.");
              return { Authorization: `Bearer ${token}` };
            },
          });
          const elapsed = performance.now() - startedAt;
          expiresAt = usage.status === "limited" ? startedAt + usage.resetAt - usage.measuredAt : null;
          delay = dailyAiUsageRefreshDelay(usage, elapsed);
          resetsBeforePoll = usage.status === "limited" && usage.resetAt - usage.measuredAt - elapsed <= 60_000;
          retryDelay = 60_000;
          // A response from before midnight is already expired. Do not flash yesterday's balance.
          publish(delay === 0 ? { status: "loading" } : { status: "ready", usage });
          return delay === 0 ? null : usage;
        } catch {
          publish({ status: "unavailable" });
          retryDelay = Math.min(retryDelay * 2, 300_000);
          return null;
        } finally {
          pending = null;
          if (!cancelled) timer = setTimeout(() => {
            // Invalidate before requesting the next day, including when the machine is offline.
            if (resetsBeforePoll) publish({ status: "loading" });
            void refresh();
          }, Math.max(100, delay));
        }
      })();
      return pending;
    };
    refreshRef.current = refresh;
    publish({ status: "loading" });
    void refresh();
    const onFocus = () => { void refresh(); };
    const onVisibility = () => { if (document.visibilityState === "visible") void refresh(); };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller?.abort();
      refreshRef.current = async () => null;
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [userId]);

  const refresh = useCallback((afterCurrent = false) => refreshRef.current(afterCurrent), []);
  const state: DailyAiUsageState = !userId ? { status: "signed-out" } : owned.userId === userId ? owned.state : { status: "loading" };
  return { state, refresh };
}
