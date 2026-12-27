"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { getIdToken } from "@/lib/firebase/auth";
import type { ClipJobSnapshot } from "@/lib/clips/types";

const TERMINAL_STATUSES = new Set(["completed", "failed", "cancelled"]);
const POLL_INTERVAL_MS = 4000;

function isTerminal(snapshot: ClipJobSnapshot | null): boolean {
  return Boolean(snapshot && TERMINAL_STATUSES.has(snapshot.status));
}

/**
 * Keeps a clip job snapshot live.
 *
 * Prefers the SSE stream (instant stage-by-stage updates) and falls back to
 * polling when the stream cannot be opened — for example after a runtime restart,
 * where the job only exists in Firestore.
 */
export function useClipJob(
  jobId: string | null,
  initial: ClipJobSnapshot | null
): {
  snapshot: ClipJobSnapshot | null;
  isLive: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  cancel: () => Promise<void>;
} {
  const [snapshot, setSnapshot] = useState<ClipJobSnapshot | null>(initial);
  const [isLive, setIsLive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const snapshotRef = useRef<ClipJobSnapshot | null>(initial);

  const apply = useCallback((next: ClipJobSnapshot) => {
    // Out-of-order delivery would otherwise make the progress bar jump backwards.
    const current = snapshotRef.current;
    if (
      current &&
      current.jobId === next.jobId &&
      new Date(next.updatedAt).getTime() < new Date(current.updatedAt).getTime()
    ) {
      return;
    }

    snapshotRef.current = next;
    setSnapshot(next);
  }, []);

  const refresh = useCallback(async () => {
    if (!jobId) return;

    try {
      const token = await getIdToken();
      if (!token) return;

      const response = await fetch(`/api/clips/jobs/${encodeURIComponent(jobId)}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });

      if (!response.ok) {
        if (response.status === 404) {
          setError("This clip job is no longer available.");
        }
        return;
      }

      const payload = (await response.json()) as { job?: ClipJobSnapshot };
      if (payload.job) {
        apply(payload.job);
      }
    } catch {
      // A failed refresh is not worth surfacing — the next tick will retry.
    }
  }, [jobId, apply]);

  const cancel = useCallback(async () => {
    if (!jobId) return;

    try {
      const token = await getIdToken();
      if (!token) return;

      await fetch(`/api/clips/jobs/${encodeURIComponent(jobId)}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}` },
      });
      await refresh();
    } catch {
      setError("Could not cancel this job.");
    }
  }, [jobId, refresh]);

  useEffect(() => {
    if (initial && initial.jobId !== snapshotRef.current?.jobId) {
      snapshotRef.current = initial;
      setSnapshot(initial);
    }
  }, [initial]);

  useEffect(() => {
    if (!jobId || isTerminal(snapshotRef.current)) {
      return;
    }

    const abortController = new AbortController();
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let cancelled = false;

    const startPolling = () => {
      if (cancelled || pollTimer) return;
      setIsLive(false);
      pollTimer = setInterval(() => {
        if (isTerminal(snapshotRef.current)) {
          if (pollTimer) clearInterval(pollTimer);
          pollTimer = null;
          return;
        }
        void refresh();
      }, POLL_INTERVAL_MS);
    };

    const consumeStream = async () => {
      const token = await getIdToken();
      if (!token || cancelled) {
        startPolling();
        return;
      }

      let response: Response;
      try {
        // fetch (not EventSource) so the ID token rides in a header, not the URL.
        response = await fetch(
          `/api/clips/jobs/${encodeURIComponent(jobId)}/stream`,
          {
            headers: { Authorization: `Bearer ${token}` },
            signal: abortController.signal,
            cache: "no-store",
          }
        );
      } catch {
        startPolling();
        return;
      }

      if (!response.ok || !response.body) {
        startPolling();
        return;
      }

      setIsLive(true);

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      try {
        while (!cancelled) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });

          let boundary = buffer.indexOf("\n\n");
          while (boundary !== -1) {
            const rawEvent = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            boundary = buffer.indexOf("\n\n");

            const dataLine = rawEvent
              .split("\n")
              .find((line) => line.startsWith("data:"));
            if (!dataLine) continue;

            try {
              const parsed = JSON.parse(dataLine.slice(5).trim()) as ClipJobSnapshot;
              apply(parsed);
            } catch {
              // Ignore malformed frames rather than tearing down the stream.
            }
          }
        }
      } catch {
        if (!cancelled && !isTerminal(snapshotRef.current)) {
          startPolling();
        }
      } finally {
        setIsLive(false);
        // One final read closes the gap between the last frame and the job's
        // persisted state.
        if (!cancelled) {
          void refresh();
        }
      }
    };

    void consumeStream();

    return () => {
      cancelled = true;
      abortController.abort();
      if (pollTimer) clearInterval(pollTimer);
    };
  }, [jobId, apply, refresh]);

  return { snapshot, isLive, error, refresh, cancel };
}
