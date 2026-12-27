"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { getIdToken } from "@/lib/firebase/auth";
import { cn } from "@/lib/utils";

type Prefs = {
  enabled: boolean;
  quietStartHour: number;
  quietEndHour: number;
  timezone: string;
  apps: { gmail: boolean; calendar: boolean };
};

async function authedJson(url: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const token = await getIdToken();
  if (!token) throw new Error("Sign in first.");
  const response = await fetch(url, {
    ...init,
    cache: "no-store",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "That did not work.");
  return payload;
}

const hourLabel = (hour: number) => `${String(hour).padStart(2, "0")}:00`;

/**
 * Opt-in: let the agent look over your connected Gmail and Calendar every few
 * hours and nudge you about things that need you. Off until you turn it on.
 */
export function AgentReviewCard() {
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    authedJson("/api/work/agent/reviews")
      .then((payload) => setPrefs(payload.prefs as Prefs))
      .catch(() => setPrefs(null)); // optional card: hidden if it cannot load
  }, []);

  const save = useCallback(async (patch: Partial<Prefs>) => {
    setSaving(true);
    try {
      // Quiet hours follow the device's time zone when reviews are turned on.
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const payload = await authedJson("/api/work/agent/reviews", {
        method: "PUT",
        body: JSON.stringify({ ...patch, ...(patch.enabled ? { timezone } : {}) }),
      });
      setPrefs(payload.prefs as Prefs);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save.");
    } finally {
      setSaving(false);
    }
  }, []);

  if (!prefs) return null;

  return (
    <section aria-label="Suggestions from your apps" className="space-y-2">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Suggestions from your apps</h3>
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 text-sm text-muted-foreground">
          {prefs.enabled
            ? `On. Every few hours your agent checks your connected Gmail and Calendar and nudges you about unanswered questions and meetings with no agenda. It never sends or changes anything, stays quiet ${hourLabel(prefs.quietStartHour)}–${hourLabel(prefs.quietEndHour)}, and shows why and where each suggestion came from.`
            : "Off. Turn it on and your agent will check your connected Gmail and Calendar every few hours and nudge you about things that need you, with the reason and a link each time."}
        </p>
        <Button type="button" size="sm" variant={prefs.enabled ? "outline" : "default"} disabled={saving} onClick={() => void save({ enabled: !prefs.enabled })}>
          {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          {prefs.enabled ? "Turn off" : "Turn on"}
        </Button>
      </div>
      {prefs.enabled ? (
        <div className="flex flex-wrap gap-2">
          {(["gmail", "calendar"] as const).map((app) => (
            <button
              key={app}
              type="button"
              disabled={saving}
              aria-pressed={prefs.apps[app]}
              onClick={() => void save({ apps: { ...prefs.apps, [app]: !prefs.apps[app] } })}
              className={cn(
                "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                prefs.apps[app] ? "border-foreground bg-foreground text-background" : "border-border text-muted-foreground hover:text-foreground"
              )}
            >
              {app === "gmail" ? "Gmail" : "Calendar"}
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}
