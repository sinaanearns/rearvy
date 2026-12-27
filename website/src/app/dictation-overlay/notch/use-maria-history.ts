"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { getIdToken } from "@/lib/firebase/auth";
import { startVisiblePolling } from "@/lib/visible-polling";
import { groupActivities } from "@/lib/activity/activity-groups";
import type { AiActivity } from "@/lib/activity/ai-activity";
import { mariaHistoryToActivities, type MariaHistoryItem } from "@/lib/activity/maria-history";

const REFRESH_MS = 15_000;
const SEARCH_DEBOUNCE_MS = 250;

/**
 * Maria's conversation for the history tab in her notch: only what was said, never the tools she used.
 * It reads the signed-in user's own history, fetches only while `active`, and polls (slowing down while
 * nothing changes) only while visible. A slow answer for an older search never replaces a newer one.
 */
export function useMariaHistory(active: boolean) {
  const [items, setItems] = useState<AiActivity[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const queryRef = useRef("");
  const timeZone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, []);

  const load = useCallback(async (text: string) => {
    try {
      const token = await getIdToken();
      if (!token) throw new Error("Sign in to Rearvy to see Maria's history.");
      const response = await fetch(`/api/activity/maria?limit=100${text ? `&q=${encodeURIComponent(text)}` : ""}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok || !payload || typeof payload !== "object") {
        throw new Error(
          payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string"
            ? payload.error
            : "Could not load Maria's history."
        );
      }
      if (queryRef.current !== text) return;
      const turns = "history" in payload && Array.isArray(payload.history) ? (payload.history as MariaHistoryItem[]) : [];
      const list = mariaHistoryToActivities(turns);
      setItems(list);
      setError("");
      return list;
    } catch (failure) {
      if (queryRef.current === text) setError(failure instanceof Error ? failure.message : "Could not load Maria's history.");
    } finally {
      if (queryRef.current === text) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!active) {
      setQuery("");
      return;
    }
    queryRef.current = query;
    setLoading(true);
    const timer = window.setTimeout(() => void load(query), query ? SEARCH_DEBOUNCE_MS : 0);
    return () => window.clearTimeout(timer);
  }, [active, query, load]);

  useEffect(() => {
    if (!active) return;
    return startVisiblePolling({
      intervalMs: REFRESH_MS,
      idleIntervalMs: 60_000,
      maxIdleIntervalMs: 300_000,
      poll: async () => {
        const list = await load(queryRef.current);
        if (!list) return;
        return { fingerprint: list.map((item) => `${item.id}:${item.status}`).join("|") };
      },
    });
  }, [active, load]);

  const groups = useMemo(() => groupActivities(items, new Date(), timeZone), [items, timeZone]);
  const reload = useCallback(() => void load(queryRef.current), [load]);

  return { groups, query, setQuery, loading, error, reload, timeZone };
}
