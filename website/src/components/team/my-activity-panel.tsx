"use client";

import { useCallback, useEffect, useState } from "react";
import { Trash2 } from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { readResponseJsonRecord } from "@/lib/api/request-body";

type Recorded = { id: string; kind: string; at: string; what: string; detail: string; minutes: number | null };
type TrailEvent = { when: string; what: string; by: string };

const buttonClass =
  "inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs font-medium transition-colors hover:bg-muted disabled:opacity-60";

/**
 * Two things people are entitled to see: what has been recorded about them
 * (their own data: they can look at it and delete it, and nobody else can read
 * it), and a plain-language trail of what happened in the business.
 */
export function MyActivityPanel() {
  const { user } = useAuth();
  const [recorded, setRecorded] = useState<Recorded[] | null>(null);
  const [trail, setTrail] = useState<TrailEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showRecorded, setShowRecorded] = useState(false);

  const request = useCallback(
    async (path: string, init?: RequestInit) => {
      if (!user) throw new Error("Sign in first.");
      const token = await user.getIdToken();
      const response = await fetch(path, { ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } });
      const payload = await readResponseJsonRecord(response);
      if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "Request failed.");
      return payload;
    },
    [user]
  );

  const load = useCallback(async () => {
    try {
      const mine = await request("/api/business-accounts/capture/mine");
      setRecorded(Array.isArray(mine.events) ? (mine.events as Recorded[]) : []);
      const activity = await request("/api/business-accounts/audit");
      setTrail(Array.isArray(activity.events) ? (activity.events as TrailEvent[]) : []);
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load activity.");
    }
  }, [request]);

  useEffect(() => {
    if (user) void load();
  }, [user, load]);

  async function deleteRecorded(window: "hour" | "day" | "all") {
    setBusy(true);
    setError(null);
    try {
      await request(`/api/business-accounts/capture/mine?window=${window}`, { method: "DELETE" });
      await load();
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Could not delete.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 px-4 pb-10">
      {error && (
        <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
          {error}
        </p>
      )}

      <section aria-label="What has been recorded about you" className="space-y-3 rounded-lg border border-border p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-medium">What has been recorded about you</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Activity waiting to be learned from, with passwords and similar already masked. Only you can see this, not even the
              business owner. It is deleted automatically once your assistant has learned from it, and after three days at most.
            </p>
          </div>
          <button className={buttonClass} onClick={() => setShowRecorded((open) => !open)} aria-expanded={showRecorded}>
            {showRecorded ? "Hide" : `View (${recorded?.length ?? 0})`}
          </button>
        </div>
        {showRecorded && (
          <>
            <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded-md border border-border text-sm">
              {(recorded ?? []).map((item) => (
                <li key={item.id} className="px-3 py-2">
                  <span className="font-medium">{item.what}</span>
                  {item.detail && <span className="text-muted-foreground"> · {item.detail}</span>}
                  <span className="block text-xs text-muted-foreground">
                    {new Date(item.at).toLocaleString()}
                    {item.minutes !== null && ` · ${item.minutes} min`}
                  </span>
                </li>
              ))}
              {(recorded ?? []).length === 0 && <li className="px-3 py-4 text-center text-sm text-muted-foreground">Nothing is waiting.</li>}
            </ul>
            <div className="flex flex-wrap gap-2">
              <button className={buttonClass} onClick={() => void deleteRecorded("hour")} disabled={busy || (recorded ?? []).length === 0}>
                <Trash2 className="size-3.5" />
                Delete the last hour
              </button>
              <button className={buttonClass} onClick={() => void deleteRecorded("day")} disabled={busy || (recorded ?? []).length === 0}>
                <Trash2 className="size-3.5" />
                Delete the last day
              </button>
              <button className={buttonClass} onClick={() => void deleteRecorded("all")} disabled={busy || (recorded ?? []).length === 0}>
                <Trash2 className="size-3.5" />
                Delete all of it now
              </button>
            </div>
          </>
        )}
      </section>

      <section aria-label="Activity" className="space-y-3 rounded-lg border border-border p-4">
        <h2 className="text-sm font-medium">Activity</h2>
        <p className="text-xs text-muted-foreground">Who did what in your business, in plain language. Never any message or call content.</p>
        <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-md border border-border text-sm">
          {trail.map((event, index) => (
            <li key={`${event.when}-${index}`} className="flex items-baseline justify-between gap-3 px-3 py-2">
              <span>
                {event.what}
                <span className="text-muted-foreground"> · {event.by}</span>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">{event.when ? new Date(event.when).toLocaleString() : ""}</span>
            </li>
          ))}
          {trail.length === 0 && <li className="px-3 py-4 text-center text-sm text-muted-foreground">Nothing yet.</li>}
        </ul>
      </section>
    </div>
  );
}
