"use client";

import { chatApi } from "@/lib/chat/chat-api";
import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import {
  mapAssistantAlertToViewModel,
  type AssistantAlertRecord,
  type AssistantAlertViewModel,
} from "@/lib/assistant-alerts";
import { createClientLogger } from "@/lib/client-diagnostics";
import { getErrorMessage } from "@/lib/error-utils";
import { startVisiblePolling } from "@/lib/visible-polling";
import {
  ASSISTANT_ALERTS_POLL_INTERVAL_MS,
  getAssistantAlertsPollDelayMs,
} from "@/lib/assistant-alerts-resilience";

const log = createClientLogger("AssistantAlerts");

type AssistantAlertsResponse = {
  alerts?: unknown;
  error?: unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isAssistantAlertRecord(value: unknown): value is AssistantAlertRecord {
  if (!isRecord(value)) {
    return false;
  }

  const severity = value.severity;
  return (
    typeof value.id === "string" &&
    typeof value.user_id === "string" &&
    (typeof value.chat_id === "string" || value.chat_id === null) &&
    (typeof value.project_id === "string" || value.project_id === null) &&
    (typeof value.message_id === "string" || value.message_id === null) &&
    typeof value.title === "string" &&
    typeof value.summary === "string" &&
    typeof value.message_text === "string" &&
    (severity === "info" || severity === "warning" || severity === "success") &&
    typeof value.source === "string" &&
    typeof value.is_read === "boolean" &&
    (typeof value.read_at === "string" || value.read_at === null) &&
    typeof value.created_at === "string" &&
    typeof value.updated_at === "string"
  );
}

async function readAssistantAlertsResponse(response: Response): Promise<AssistantAlertsResponse> {
  const payload = (await response.json().catch(() => null)) as unknown;
  if (!isRecord(payload)) {
    return {};
  }

  return {
    alerts: payload.alerts,
    error: payload.error,
  };
}

function getResponseError(payload: { error?: unknown }, fallback: string) {
  return typeof payload.error === "string" && payload.error.trim() ? payload.error : fallback;
}

export function useAssistantAlerts() {
  const { user, loading } = useAuth();
  const [alerts, setAlerts] = useState<AssistantAlertViewModel[]>([]);

  useEffect(() => {
    if (loading || !user) {
      setAlerts([]);
      return;
    }

    let active = true;
    let consecutiveFailures = 0;
    let hasLoggedCurrentFailure = false;

    const loadAlerts = async (signal: AbortSignal) => {
      let nextDelayMs = ASSISTANT_ALERTS_POLL_INTERVAL_MS;

      try {
        const token = await user.getIdToken();
        if (!token || !active || signal.aborted) {
          return;
        }

        const response = await fetch(chatApi("/api/assistant/alerts?limit=10"), {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
          signal,
        });

        const data = await readAssistantAlertsResponse(response);

        if (!active) {
          return;
        }

        if (!response.ok) {
          consecutiveFailures += 1;
          nextDelayMs = getAssistantAlertsPollDelayMs({
            baseDelayMs: ASSISTANT_ALERTS_POLL_INTERVAL_MS,
            consecutiveFailures,
            retryAfter: response.headers.get("Retry-After"),
          });

          if (!hasLoggedCurrentFailure) {
            log.warn(
              `${getResponseError(data, "Failed to load assistant alerts")}; retrying in ${Math.ceil(nextDelayMs / 1_000)}s.`
            );
            hasLoggedCurrentFailure = true;
          }
          return { fingerprint: "unavailable", retryAfterMs: nextDelayMs };
        }

        const nextAlerts = Array.isArray(data.alerts)
          ? data.alerts.filter(isAssistantAlertRecord).map(mapAssistantAlertToViewModel)
          : [];
        setAlerts(nextAlerts);
        consecutiveFailures = 0;
        hasLoggedCurrentFailure = false;
        return { fingerprint: JSON.stringify(data.alerts) };
      } catch (error) {
        if (!active || signal.aborted) {
          return;
        }

        consecutiveFailures += 1;
        nextDelayMs = getAssistantAlertsPollDelayMs({
          baseDelayMs: ASSISTANT_ALERTS_POLL_INTERVAL_MS,
          consecutiveFailures,
        });

        if (!hasLoggedCurrentFailure) {
          log.warn(
            `Failed to fetch assistant alerts; retrying in ${Math.ceil(nextDelayMs / 1_000)}s:`,
            error
          );
          hasLoggedCurrentFailure = true;
        }
        return { fingerprint: "unavailable", retryAfterMs: nextDelayMs };
      }
    };

    const stop = startVisiblePolling({
      intervalMs: ASSISTANT_ALERTS_POLL_INTERVAL_MS,
      idleIntervalMs: 60_000,
      refreshEvent: "rearvy:alerts-changed",
      poll: loadAlerts,
    });

    return () => {
      active = false;
      stop();
    };
  }, [loading, user]);

  const unreadCount = useMemo(
    () => alerts.filter((alert) => !alert.isRead).length,
    [alerts]
  );

  const markAlertRead = async (alertId: string, nextIsRead = true) => {
    setAlerts((current) =>
      current.map((alert) =>
        alert.id === alertId ? { ...alert, isRead: nextIsRead } : alert
      )
    );

    if (!user) {
      return;
    }

    try {
      const token = await user.getIdToken();
      if (!token) {
        return;
      }

      const response = await fetch(chatApi("/api/assistant/alerts"), {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ id: alertId, isRead: nextIsRead }),
      });

      if (!response.ok) {
        const data = await readAssistantAlertsResponse(response);
        throw new Error(getResponseError(data, "Failed to update assistant alert"));
      }
      window.dispatchEvent(new Event("rearvy:alerts-changed"));
    } catch (error) {
      log.error("Failed to mark assistant alert read:", error);
      setAlerts((current) =>
        current.map((alert) =>
          alert.id === alertId ? { ...alert, isRead: !nextIsRead } : alert
        )
      );
      if (getErrorMessage(error, "")) {
        log.warn("Assistant alert read status was rolled back.");
      }
    }
  };

  const markAllRead = async () => {
    const unreadAlerts = alerts.filter((alert) => !alert.isRead);
    if (unreadAlerts.length === 0) {
      return;
    }

    setAlerts((current) => current.map((alert) => ({ ...alert, isRead: true })));

    await Promise.all(unreadAlerts.map((alert) => markAlertRead(alert.id, true)));
  };

  return {
    alerts,
    unreadCount,
    markAlertRead,
    markAllRead,
  };
}
