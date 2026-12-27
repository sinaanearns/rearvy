"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getCurrentUser, getIdToken, onAuthChange } from "@/lib/firebase/auth";
import type { IslandActivity } from "@/lib/voice/notch/island/island-activity";
import { parseComputerTaskState, type ComputerTaskInput } from "@/lib/voice/notch/island/island-sources";
import { parseIslandSnapshot, parseNativeActivities } from "@/lib/voice/notch/island/island-wire";

/** The dock window's native bridge for the island; absent in a plain browser. */
export type IslandBridge = {
  getActivities?: () => Promise<unknown>;
  onActivities?: (callback: (payload: unknown) => void) => () => void;
  onComputerTask?: (callback: (state: unknown) => void) => () => void;
  action: (activityId: string, action: string) => Promise<{ ok: boolean; reason?: string }>;
  openPath?: (path: string) => Promise<{ ok: boolean; reason?: string }>;
  setFocus: (focused: boolean) => Promise<{ ok: boolean }>;
  onBlur?: (callback: () => void) => () => void;
};

export function getIslandBridge(): IslandBridge | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { electron?: { island?: IslandBridge } }).electron?.island;
}

/**
 * Refresh the account snapshot while the dock is open so urgent notices arrive
 * even when the user has not opened the notch. Hover/focus can refresh it sooner.
 * Native activities still come from the desktop bridge without server reads.
 */
const CLOUD_REFRESH_MIN_GAP_MS = 60_000;
const CLOUD_BACKGROUND_REFRESH_MS = 120_000;
const CLOUD_RETRY_MAX_MS = 600_000;

/** Ticks while a clock or countdown is on screen, and slowly otherwise so staleness still updates. */
export function useIslandClock(fast: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), fast ? 1000 : 15_000);
    return () => window.clearInterval(timer);
  }, [fast]);
  return now;
}

export type IslandSources = {
  /** The signed-in account, or null. Everything account-specific is keyed to it. */
  userId: string | null;
  cloud: IslandActivity[];
  native: IslandActivity[];
  computerTask: ComputerTaskInput | null;
  /** Fetches account data now, e.g. after an action. */
  refreshCloud: () => void;
  /** Fetches account data only if the last fetch is older than a minute; for hover and focus. */
  refreshCloudIfStale: () => void;
  /** Hides a cloud activity right away, after the server confirmed the user's choice. */
  dropCloud: (id: string) => void;
};

export type IslandServerResult = { ok: boolean; href?: string; taskId?: string; error?: string; reason?: string };

/** Dismiss, postpone, start or open the evidence of a suggestion. The server rechecks access every time. */
export async function postIslandAction(body: { action: "dismiss" | "later" | "start" | "open-evidence"; activityId: string; evidenceId?: string }): Promise<IslandServerResult> {
  const token = await getIdToken();
  if (!token) return { ok: false, error: "Sign in again to continue." };
  const response = await fetch("/api/assistant/island", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => ({}))) as IslandServerResult;
  return response.ok ? { ...payload, ok: true } : { ok: false, error: payload.error ?? "That could not be completed.", reason: payload.reason };
}

/**
 * Brings the island's outside information in: the signed-in account, the cloud
 * snapshot (bounded polling, backing off on failure), native desktop activities
 * and the computer-task state. Switching or leaving an account clears
 * everything that belonged to the old one before anything new arrives.
 */
export function useIslandSources(): IslandSources {
  const [userId, setUserId] = useState<string | null>(() => getCurrentUser()?.uid ?? null);
  const [cloud, setCloud] = useState<IslandActivity[]>([]);
  const [native, setNative] = useState<IslandActivity[]>([]);
  const [computerTask, setComputerTask] = useState<ComputerTaskInput | null>(null);
  const userIdRef = useRef(userId);
  const cloudRevisionRef = useRef(0);
  const refreshRef = useRef<() => void>(() => undefined);
  const staleRefreshRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    userIdRef.current = userId;
  }, [userId]);

  useEffect(() => {
    return onAuthChange((user) => {
      const next = user?.uid ?? null;
      if (next === userIdRef.current) return;
      userIdRef.current = next;
      // Drop the previous account's content immediately, before any new data can arrive.
      setCloud([]);
      setComputerTask(null);
      setUserId(next);
    });
  }, []);

  useEffect(() => {
    if (!userId) return;
    const lifetime = new AbortController();
    let inFlight = false;
    let refreshPending = false;
    let lastFetchAt = 0;
    let delay = CLOUD_BACKGROUND_REFRESH_MS;
    let timer: number | undefined;

    const poll = async () => {
      if (lifetime.signal.aborted || inFlight) return;
      window.clearTimeout(timer);
      inFlight = true;
      lastFetchAt = Date.now();
      const revision = cloudRevisionRef.current;
      const isCurrent = () => !lifetime.signal.aborted && userIdRef.current === userId && cloudRevisionRef.current === revision;
      try {
        const token = await getIdToken();
        if (!token || !isCurrent()) return;
        const response = await fetch("/api/assistant/island", {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
          signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(20_000)]),
        });
        if (!isCurrent()) return;
        if (response.status === 401 || response.status === 403) {
          setCloud([]);
          delay = CLOUD_RETRY_MAX_MS;
          return;
        }
        if (!response.ok) throw new Error(`Island snapshot failed (${response.status})`);
        const parsed = parseIslandSnapshot(await response.json(), userId, Date.now());
        // A response for another account (a late reply after switching) is never shown.
        if (!isCurrent() || !parsed) return;
        setCloud(parsed.activities);
        delay = CLOUD_BACKGROUND_REFRESH_MS;
      } catch {
        // Keep what is shown until it becomes stale, then retry with backoff.
        delay = Math.min(delay * 2, CLOUD_RETRY_MAX_MS);
      } finally {
        inFlight = false;
        if (!lifetime.signal.aborted && userIdRef.current === userId) {
          timer = window.setTimeout(() => void poll(), refreshPending ? 0 : delay);
          refreshPending = false;
        }
      }
    };

    refreshRef.current = () => {
      if (inFlight) refreshPending = true;
      else void poll();
    };
    staleRefreshRef.current = () => {
      if (Date.now() - lastFetchAt >= CLOUD_REFRESH_MIN_GAP_MS) void poll();
    };
    void poll();
    return () => {
      lifetime.abort();
      window.clearTimeout(timer);
      refreshRef.current = () => undefined;
      staleRefreshRef.current = () => undefined;
    };
  }, [userId]);

  useEffect(() => {
    const bridge = getIslandBridge();
    if (!bridge) return;
    let cancelled = false;
    const apply = (payload: unknown) => {
      if (!cancelled) setNative(parseNativeActivities(payload, Date.now()));
    };
    void bridge.getActivities?.().then(apply).catch(() => undefined);
    const offActivities = bridge.onActivities?.(apply);
    const offTask = bridge.onComputerTask?.((raw) => {
      if (!cancelled) setComputerTask(parseComputerTaskState(raw));
    });
    return () => {
      cancelled = true;
      offActivities?.();
      offTask?.();
    };
  }, []);

  const refreshCloud = useCallback(() => refreshRef.current(), []);
  const refreshCloudIfStale = useCallback(() => staleRefreshRef.current(), []);
  const dropCloud = useCallback((id: string) => {
    cloudRevisionRef.current += 1;
    setCloud((list) => list.filter((activity) => activity.id !== id));
  }, []);
  return { userId, cloud, native, computerTask, refreshCloud, refreshCloudIfStale, dropCloud };
}
