import type {
  AssistantAlertRecord,
  AssistantAlertSeverity,
} from "@/lib/assistant-alerts";

/**
 * Push notification policy and payload construction.
 *
 * Everything here is pure so the decision to interrupt someone — the one part
 * of notifications people actually feel — is fully testable. Delivery lives in
 * `push-store.ts`; this file decides whether a notification should be sent at
 * all, and what it should say.
 */
export type PushPlatform = "web" | "android" | "ios" | "desktop";

export type PushToken = {
  token: string;
  platform: PushPlatform;
  label: string;
  created_at: string;
  last_seen_at: string;
};

export type NotificationPreferences = {
  /** Master switch. When false nothing is delivered, whatever else says. */
  push_enabled: boolean;
  /** Severities allowed to interrupt. Others still appear in the center. */
  severities: AssistantAlertSeverity[];
  /** Sources muted entirely, e.g. a noisy connector. */
  muted_sources: string[];
  /** Local-time quiet hours as 24h numbers; 22 to 7 means overnight. */
  quiet_hours_start: number | null;
  quiet_hours_end: number | null;
  timezone: string;
  /** Severities that are urgent enough to ignore quiet hours. */
  quiet_hours_override_severities: AssistantAlertSeverity[];
};

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  push_enabled: false,
  severities: ["warning", "success"],
  muted_sources: [],
  quiet_hours_start: null,
  quiet_hours_end: null,
  timezone: "UTC",
  quiet_hours_override_severities: [],
};

const PLATFORMS: PushPlatform[] = ["web", "android", "ios", "desktop"];
const SEVERITIES: AssistantAlertSeverity[] = ["info", "warning", "success"];

function clampHour(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const hour = Number(value);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return null;
  return hour;
}

function text(value: unknown, fallback: string, maxLength: number) {
  return typeof value === "string" && value.trim()
    ? value.trim().slice(0, maxLength)
    : fallback;
}

export function normalizeNotificationPreferences(
  input: unknown
): NotificationPreferences {
  const source =
    input && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const severities = Array.isArray(source.severities)
    ? SEVERITIES.filter((severity) =>
        (source.severities as unknown[]).includes(severity)
      )
    : DEFAULT_NOTIFICATION_PREFERENCES.severities;
  return {
    push_enabled: source.push_enabled === true,
    severities,
    muted_sources: Array.isArray(source.muted_sources)
      ? Array.from(
          new Set(
            (source.muted_sources as unknown[])
              .map((entry) => text(entry, "", 120))
              .filter(Boolean)
          )
        ).slice(0, 50)
      : [],
    quiet_hours_start: clampHour(source.quiet_hours_start),
    quiet_hours_end: clampHour(source.quiet_hours_end),
    timezone: text(source.timezone, "UTC", 80),
    quiet_hours_override_severities: Array.isArray(
      source.quiet_hours_override_severities
    )
      ? SEVERITIES.filter((severity) =>
          (source.quiet_hours_override_severities as unknown[]).includes(severity)
        )
      : [],
  };
}

export function withAgentNotifications(
  preferences: NotificationPreferences,
  enabled: boolean
): NotificationPreferences {
  return {
    ...preferences,
    push_enabled: enabled ? true : preferences.push_enabled,
    muted_sources: enabled
      ? preferences.muted_sources.filter((source) => source !== "work-agent")
      : Array.from(new Set([...preferences.muted_sources, "work-agent"])),
  };
}

/** An FCM registration token, kept only if it looks like one. */
export function normalizePushToken(input: unknown, now: string): PushToken | null {
  const source =
    input && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const token = text(source.token, "", 4_096);
  // FCM tokens are long opaque strings; anything short or containing
  // whitespace is not one and would only produce delivery errors.
  if (token.length < 32 || /\s/.test(token)) return null;
  const platform = PLATFORMS.includes(source.platform as PushPlatform)
    ? (source.platform as PushPlatform)
    : "web";
  return {
    token,
    platform,
    label: text(source.label, `${platform} device`, 120),
    created_at: text(source.created_at, now, 40),
    last_seen_at: now,
  };
}

/**
 * The local hour for a timezone. An unknown timezone falls back to UTC rather
 * than throwing, because a bad preference must never block a notification
 * pipeline.
 */
export function localHourIn(timezone: string, at: Date): number {
  try {
    const formatted = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hour: "numeric",
      hour12: false,
    }).format(at);
    const hour = Number(formatted);
    return Number.isInteger(hour) ? hour % 24 : at.getUTCHours();
  } catch {
    return at.getUTCHours();
  }
}

export function isWithinQuietHours(
  preferences: NotificationPreferences,
  at: Date
) {
  const { quiet_hours_start: start, quiet_hours_end: end } = preferences;
  if (start === null || end === null || start === end) return false;
  const hour = localHourIn(preferences.timezone, at);
  // A window that wraps midnight (22 to 7) is inclusive on both sides of it.
  return start < end ? hour >= start && hour < end : hour >= start || hour < end;
}

export type PushDecision = {
  send: boolean;
  reason: string;
};

/**
 * Whether one alert should become a push notification. The alert is stored in
 * the notification center either way; this only governs the interruption.
 */
export function shouldSendPush(
  alert: Pick<AssistantAlertRecord, "severity" | "source" | "is_read">,
  preferences: NotificationPreferences,
  options: { at?: Date; hasTokens?: boolean } = {}
): PushDecision {
  if (!preferences.push_enabled) {
    return { send: false, reason: "Push notifications are turned off." };
  }
  if (options.hasTokens === false) {
    return { send: false, reason: "No device is registered for push." };
  }
  if (alert.is_read) {
    return { send: false, reason: "The alert was already read." };
  }
  if (preferences.muted_sources.includes(alert.source)) {
    return { send: false, reason: `Source '${alert.source}' is muted.` };
  }
  if (!preferences.severities.includes(alert.severity)) {
    return {
      send: false,
      reason: `Severity '${alert.severity}' is not set to notify.`,
    };
  }
  if (isWithinQuietHours(preferences, options.at ?? new Date())) {
    if (!preferences.quiet_hours_override_severities.includes(alert.severity)) {
      return { send: false, reason: "Quiet hours are active." };
    }
    return { send: true, reason: "Urgent enough to override quiet hours." };
  }
  return { send: true, reason: "The alert matches the notification policy." };
}

export type PushMessage = {
  title: string;
  body: string;
  data: Record<string, string>;
};

/**
 * Builds the notification payload. FCM data values must all be strings, and the
 * body is trimmed to what a notification shade will actually show.
 */
export function buildPushMessage(
  alert: Pick<
    AssistantAlertRecord,
    "id" | "title" | "summary" | "severity" | "source" | "chat_id" | "project_id"
  >,
  options: { href?: string } = {}
): PushMessage {
  return {
    title: text(alert.title, "Rearvy", 120),
    body: text(alert.summary, "You have a new Rearvy update.", 240),
    data: {
      alertId: String(alert.id),
      severity: alert.severity,
      source: String(alert.source ?? "rearvy"),
      chatId: alert.chat_id ?? "",
      projectId: alert.project_id ?? "",
      href: options.href ?? "/chat",
    },
  };
}

/** The web worker displays data messages; native apps retain FCM display. */
export function buildPushDeliveryMessages(
  message: PushMessage, tokens: PushToken[], options: { expiresAt?: number; nowMs?: number } = {}
) {
  const expiresAt = options.expiresAt;
  const ttl = expiresAt === undefined ? null : expiresAt - (options.nowMs ?? Date.now());
  if (ttl !== null && ttl <= 0) return [];
  return tokens.map((device) => ({
    token: device.token,
    data: { ...message.data, title: message.title, body: message.body } as Record<string, string>,
    ...((device.platform === "android" || device.platform === "ios")
      ? { notification: { title: message.title, body: message.body } }
      : {}),
    ...(ttl !== null && expiresAt !== undefined ? {
      android: { ttl },
      apns: { headers: { "apns-expiration": String(Math.floor(expiresAt / 1000)) } },
      webpush: { headers: { TTL: String(Math.floor(ttl / 1000)) } },
    } : {}),
  }));
}

/**
 * Tokens FCM reported as permanently invalid, which must be removed so a dead
 * device does not keep consuming delivery attempts.
 */
export const UNRECOVERABLE_PUSH_ERRORS = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
  "messaging/invalid-argument",
]);

export function tokensToPrune(
  tokens: string[],
  responses: Array<{ success: boolean; error?: { code?: string } | null }>
) {
  return tokens.filter((_token, index) => {
    const response = responses[index];
    if (!response || response.success) return false;
    const code = response.error?.code ?? "";
    return UNRECOVERABLE_PUSH_ERRORS.has(code);
  });
}
