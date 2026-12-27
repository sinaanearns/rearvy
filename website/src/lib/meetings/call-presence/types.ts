import type { CopilotCard } from "@/lib/meetings/meeting-copilot";
import type { MeetingSummary, MeetingTurn } from "@/lib/meetings/meeting-model";

export const DEFAULT_MARIA_CALL_BOT_NAME = "Maria (Rearvy)";

export const CALL_PRESENCE_MODES = [
  "on_call",
  "background_anonymous",
  "both",
] as const;
export type CallPresenceMode = (typeof CALL_PRESENCE_MODES)[number];

export const CALL_VOICE_MODES = [
  "muted_until_asked",
  "wake_word_active",
] as const;
export type CallVoiceMode = (typeof CALL_VOICE_MODES)[number];

export const CALL_PLATFORMS = [
  "google_meet",
  "zoom",
  "teams",
  "local",
] as const;
export type CallPlatform = (typeof CALL_PLATFORMS)[number];

export const CALL_BOT_PROVIDERS = [
  "attendee",
  "recall",
  "background_only",
] as const;
export type CallBotProviderId = (typeof CALL_BOT_PROVIDERS)[number];

export const CALL_SESSION_STATUSES = [
  "scheduled",
  "joining",
  "in_waiting_room",
  "in_call",
  "speaking",
  "background_active",
  "leaving",
  "ended",
  "failed",
] as const;
export type CallSessionStatus = (typeof CALL_SESSION_STATUSES)[number];

export type CallAttendee = {
  name: string;
  email?: string | null;
  initials: string;
};

export type BackgroundActionResult = {
  id: string;
  instruction: string;
  answer: string;
  createdAt: string;
  audience: "owner_private";
  promotedToCall?: boolean;
};

export type SpokenCallUtterance = {
  id: string;
  text: string;
  trigger: "manual" | "wake_word" | "promoted_card";
  deliveredVia: "audio" | "chat" | "queued";
  createdAt: string;
};

export type MeetingCallSession = {
  id: string;
  userId: string;
  calendarEventId: string | null;
  meetingUrl: string | null;
  platform: CallPlatform;
  title: string;
  attendees: CallAttendee[];
  botDisplayName: string;
  presenceMode: CallPresenceMode;
  voiceMode: CallVoiceMode;
  status: CallSessionStatus;
  provider: CallBotProviderId;
  providerBotId: string | null;
  announceInChat: boolean;
  maxDurationMinutes: number;
  autoLeaveAloneSeconds: number;
  scheduledStartAt: string | null;
  startedAt: string;
  updatedAt: string;
  endedAt: string | null;
  /** Public, speaker-attributed turns heard on the call (or local capture in background mode). */
  publicTurns: MeetingTurn[];
  /** Owner-private silent copilot whispers. Never spoken publicly unless promoted. */
  privateCopilotCards: CopilotCard[];
  /** Owner-private background research/worker runs triggered mid-call. */
  backgroundActions: BackgroundActionResult[];
  /** Utterances Maria (Rearvy) actually spoke or posted publicly on the call. */
  spokenHistory: SpokenCallUtterance[];
  summary: MeetingSummary | null;
  lastError: string | null;
};

export type UpcomingMeetingItem = {
  calendarEventId: string;
  title: string;
  startTime: string;
  endTime: string;
  meetingUrl: string;
  platform: Exclude<CallPlatform, "local">;
  attendees: CallAttendee[];
  activeSessionId: string | null;
  activePresenceMode: CallPresenceMode | null;
  activeStatus: CallSessionStatus | null;
};

const MAX_BOT_NAME_LENGTH = 60;
const MAX_URL_LENGTH = 2048;

export function normalizePresenceMode(
  raw: unknown,
  fallback: CallPresenceMode = "both"
): CallPresenceMode {
  if (typeof raw !== "string") return fallback;
  const cleaned = raw.trim().toLowerCase();
  if (cleaned === "on_call" || cleaned === "on-call" || cleaned === "call") {
    return "on_call";
  }
  if (
    cleaned === "background_anonymous" ||
    cleaned === "background" ||
    cleaned === "anonymous" ||
    cleaned === "silent"
  ) {
    return "background_anonymous";
  }
  if (cleaned === "both" || cleaned === "hybrid") {
    return "both";
  }
  return fallback;
}

export function normalizeVoiceMode(
  raw: unknown,
  fallback: CallVoiceMode = "muted_until_asked"
): CallVoiceMode {
  if (typeof raw !== "string") return fallback;
  const cleaned = raw.trim().toLowerCase();
  if (cleaned === "wake_word_active" || cleaned === "voice_active" || cleaned === "active") {
    return "wake_word_active";
  }
  if (cleaned === "muted_until_asked" || cleaned === "muted" || cleaned === "manual") {
    return "muted_until_asked";
  }
  return fallback;
}

export function normalizeBotDisplayName(raw: unknown): string {
  if (typeof raw !== "string") return DEFAULT_MARIA_CALL_BOT_NAME;
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_BOT_NAME_LENGTH);
  return cleaned || DEFAULT_MARIA_CALL_BOT_NAME;
}

export function isCallSessionLive(status: CallSessionStatus): boolean {
  return (
    status === "scheduled" ||
    status === "joining" ||
    status === "in_waiting_room" ||
    status === "in_call" ||
    status === "speaking" ||
    status === "background_active"
  );
}

export function requiresBotOnCall(mode: CallPresenceMode): boolean {
  return mode === "on_call" || mode === "both";
}

export function runsPrivateBackground(mode: CallPresenceMode): boolean {
  return mode === "background_anonymous" || mode === "both";
}

/**
 * Validates and normalizes an external meeting URL.
 * Strictly allowlists Google Meet, Zoom, and Microsoft Teams HTTPS join URLs
 * to prevent SSRF or arbitrary browsing by the bot runtime.
 */
export function parseMeetingUrl(
  raw: unknown
): { url: string; platform: Exclude<CallPlatform, "local"> } | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed.startsWith("http") ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") return null;
  const host = parsed.hostname.toLowerCase();

  if (host === "meet.google.com") {
    const code = parsed.pathname.replace(/^\/+/, "").split("/")[0] || "";
    if (!code || code.length < 3) return null;
    return { url: parsed.toString(), platform: "google_meet" };
  }

  if (host === "zoom.us" || host.endsWith(".zoom.us")) {
    if (!/^\/(j|wc|my|s)\//i.test(parsed.pathname)) return null;
    return { url: parsed.toString(), platform: "zoom" };
  }

  if (
    host === "teams.microsoft.com" ||
    host === "teams.live.com" ||
    host === "gov.teams.microsoft.us"
  ) {
    if (!parsed.pathname || parsed.pathname === "/") return null;
    return { url: parsed.toString(), platform: "teams" };
  }

  return null;
}

const EMBEDDED_MEETING_URL_REGEX =
  /https:\/\/(?:meet\.google\.com\/[a-z0-9-]+(?:\/[^\s<>"')]+)?|(?:[a-z0-9-]+\.)?zoom\.us\/(?:j|wc|my|s)\/[^\s<>"')]+|teams\.(?:microsoft|live)\.com\/[^\s<>"')]+)/i;

export function initialsForAttendee(nameOrEmail: string): string {
  const cleaned = nameOrEmail.trim();
  if (!cleaned) return "?";
  const base = cleaned.includes("@") ? cleaned.split("@")[0] : cleaned;
  const parts = base
    .split(/[\s._-]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export function extractMeetingFromCalendarEvent(
  event: Record<string, unknown>
): Omit<UpcomingMeetingItem, "activeSessionId" | "activePresenceMode" | "activeStatus"> | null {
  const id = typeof event.id === "string" ? event.id : "";
  const title =
    typeof event.summary === "string" && event.summary.trim()
      ? event.summary.trim().slice(0, 160)
      : "Untitled Meeting";

  const startObj = event.start as Record<string, unknown> | undefined;
  const endObj = event.end as Record<string, unknown> | undefined;
  const startTime =
    (typeof startObj?.dateTime === "string" && startObj.dateTime) ||
    (typeof startObj?.date === "string" && startObj.date) ||
    "";
  const endTime =
    (typeof endObj?.dateTime === "string" && endObj.dateTime) ||
    (typeof endObj?.date === "string" && endObj.date) ||
    startTime;

  if (!id || !startTime) return null;

  const candidateUrls: string[] = [];
  if (typeof event.hangoutLink === "string") {
    candidateUrls.push(event.hangoutLink);
  }
  const conf = event.conferenceData as Record<string, unknown> | undefined;
  if (Array.isArray(conf?.entryPoints)) {
    for (const entry of conf.entryPoints) {
      if (entry && typeof entry === "object") {
        const uri = (entry as Record<string, unknown>).uri;
        if (typeof uri === "string") candidateUrls.push(uri);
      }
    }
  }
  for (const field of [event.location, event.description]) {
    if (typeof field === "string") {
      const match = field.match(EMBEDDED_MEETING_URL_REGEX);
      if (match?.[0]) candidateUrls.push(match[0]);
    }
  }

  let resolved: { url: string; platform: Exclude<CallPlatform, "local"> } | null = null;
  for (const candidate of candidateUrls) {
    const parsed = parseMeetingUrl(candidate);
    if (parsed) {
      resolved = parsed;
      break;
    }
  }
  if (!resolved) return null;

  const attendees: CallAttendee[] = [];
  if (Array.isArray(event.attendees)) {
    for (const raw of event.attendees.slice(0, 12)) {
      if (!raw || typeof raw !== "object") continue;
      const rec = raw as Record<string, unknown>;
      const email = typeof rec.email === "string" ? rec.email.trim() : null;
      const displayName =
        typeof rec.displayName === "string" && rec.displayName.trim()
          ? rec.displayName.trim()
          : email?.split("@")[0] || "Guest";
      attendees.push({
        name: displayName.slice(0, 80),
        email,
        initials: initialsForAttendee(displayName || email || "Guest"),
      });
    }
  }

  return {
    calendarEventId: id,
    title,
    startTime,
    endTime,
    meetingUrl: resolved.url,
    platform: resolved.platform,
    attendees,
  };
}

const WAKE_WORD_REGEX =
  /(?:^|[\s,;.!?])(?:hey\s+|hi\s+|ok(?:ay)?\s+)?(?:maria(?:\s*\(rearvy\))?|rearvy)[\s,:;.!?-]+(.{3,})$/i;

/**
 * Checks whether a live meeting utterance directly addresses Maria (Rearvy)
 * and extracts the spoken request.
 */
export function detectMariaWakeWord(utterance: string): string | null {
  const cleaned = utterance.replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  const match = cleaned.match(WAKE_WORD_REGEX);
  if (!match?.[1]) return null;
  const query = match[1].trim();
  return query.length >= 3 ? query.slice(0, 600) : null;
}
