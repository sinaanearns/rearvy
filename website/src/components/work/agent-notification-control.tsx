"use client";

import { useEffect, useState } from "react";
import { Bell, BellOff } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { NotificationRequest } from "@/lib/notifications/notification-client";
import {
  enablePushNotifications,
  getPushAvailability,
} from "@/lib/notifications/push-client";
import {
  normalizeNotificationPreferences,
  type NotificationPreferences,
} from "@/lib/notifications/push";

export function AgentNotificationControl({ authFetch }: { authFetch: NotificationRequest }) {
  const [preferences, setPreferences] = useState<NotificationPreferences | null>(null);
  const [availability, setAvailability] = useState<Awaited<ReturnType<typeof getPushAvailability>> | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void authFetch("/api/notifications/preferences", { signal: controller.signal })
      .then((payload) => {
        if (!controller.signal.aborted) {
          setPreferences(normalizeNotificationPreferences(payload.preferences));
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("Could not load notification settings.");
      });
    void getPushAvailability().then((result) => {
      if (!controller.signal.aborted) setAvailability(result);
    });
    return () => controller.abort();
  }, [authFetch]);

  const enabled = Boolean(preferences?.push_enabled &&
    !preferences.muted_sources.includes("work-agent"));

  async function change(enabled: boolean) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (enabled) {
        const result = await enablePushNotifications(authFetch);
        if (!result.ok) throw new Error(result.reason);
      }
      const payload = await authFetch("/api/notifications/preferences", {
        method: "PATCH",
        body: JSON.stringify({ workAgentEnabled: enabled }),
      });
      setPreferences(normalizeNotificationPreferences(payload.preferences));
      setNotice(enabled
        ? "This device is registered. Your quiet hours and notification preferences apply."
        : "Work notifications are muted. Updates remain in the conversation.");
    } catch (changeError) {
      setError(changeError instanceof Error ? changeError.message : "Could not change notification settings.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {enabled ? "Work notifications allowed" : "Get notified about results and approval requests"}
        </p>
        <div className="flex flex-wrap gap-2">
          {enabled ? (
            <Button type="button" variant="ghost" size="sm" disabled={busy}
              onClick={() => void change(false)}>
              <BellOff className="h-4 w-4" aria-hidden /> Mute work notifications
            </Button>
          ) : null}
          <Button type="button" variant="outline" size="sm"
            disabled={busy || !availability?.ok}
            onClick={() => void change(true)}>
            <Bell className="h-4 w-4" aria-hidden />
            {busy ? "Saving…" : "Notify me on this device"}
          </Button>
        </div>
      </div>
      {availability && !availability.ok ? (
        <p className="text-xs text-muted-foreground">{availability.reason}</p>
      ) : null}
      {notice ? <p role="status" className="text-xs text-muted-foreground">{notice}</p> : null}
      {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
}
