import { randomUUID } from "node:crypto";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import type { CopilotCard } from "@/lib/meetings/meeting-copilot";
import type { MeetingSummary, MeetingTurn } from "@/lib/meetings/meeting-model";
import {
  DEFAULT_MARIA_CALL_BOT_NAME,
  type BackgroundActionResult,
  type CallAttendee,
  type CallBotProviderId,
  type CallPlatform,
  type CallPresenceMode,
  type CallSessionStatus,
  type CallVoiceMode,
  type MeetingCallSession,
  type SpokenCallUtterance,
  isCallSessionLive,
} from "./types";

const MAX_STORED_TURNS = 400;
const MAX_COPILOT_CARDS = 24;
const MAX_BACKGROUND_ACTIONS = 20;
const MAX_SPOKEN_HISTORY = 40;

const collection = () => adminDb.collection(COLLECTIONS.MEETING_CALL_SESSIONS);

export async function createCallSession(input: {
  userId: string;
  calendarEventId?: string | null;
  meetingUrl: string | null;
  platform: CallPlatform;
  title: string;
  attendees?: CallAttendee[];
  botDisplayName?: string;
  presenceMode: CallPresenceMode;
  voiceMode: CallVoiceMode;
  status: CallSessionStatus;
  provider: CallBotProviderId;
  providerBotId?: string | null;
  announceInChat?: boolean;
  maxDurationMinutes?: number;
  scheduledStartAt?: string | null;
  lastError?: string | null;
}): Promise<MeetingCallSession> {
  const now = new Date().toISOString();
  const id = randomUUID().replace(/-/g, "");
  const session: MeetingCallSession = {
    id,
    userId: input.userId,
    calendarEventId: input.calendarEventId ?? null,
    meetingUrl: input.meetingUrl,
    platform: input.platform,
    title: input.title.trim().slice(0, 160) || "Meeting",
    attendees: (input.attendees ?? []).slice(0, 16),
    botDisplayName: input.botDisplayName || DEFAULT_MARIA_CALL_BOT_NAME,
    presenceMode: input.presenceMode,
    voiceMode: input.voiceMode,
    status: input.status,
    provider: input.provider,
    providerBotId: input.providerBotId ?? null,
    announceInChat: input.announceInChat ?? true,
    maxDurationMinutes: Math.min(Math.max(input.maxDurationMinutes ?? 120, 15), 240),
    autoLeaveAloneSeconds: 120,
    scheduledStartAt: input.scheduledStartAt ?? null,
    startedAt: now,
    updatedAt: now,
    endedAt: null,
    publicTurns: [],
    privateCopilotCards: [],
    backgroundActions: [],
    spokenHistory: [],
    summary: null,
    lastError: input.lastError ?? null,
  };

  await collection().doc(id).set(session);
  return session;
}

export async function getOwnedCallSession(
  userId: string,
  sessionId: string
): Promise<MeetingCallSession | null> {
  if (!sessionId || !/^[a-z0-9_-]{8,128}$/i.test(sessionId)) return null;
  const snap = await collection().doc(sessionId).get();
  if (!snap.exists) return null;
  const data = snap.data() as MeetingCallSession | undefined;
  if (!data || data.userId !== userId) return null;
  return data;
}

export async function findCallSessionByProviderBotId(
  providerBotId: string
): Promise<MeetingCallSession | null> {
  if (!providerBotId) return null;
  const snap = await collection()
    .where("providerBotId", "==", providerBotId)
    .limit(1)
    .get();
  const doc = snap.docs[0];
  return doc ? (doc.data() as MeetingCallSession) : null;
}

export async function listUserCallSessions(
  userId: string,
  limit = 15
): Promise<MeetingCallSession[]> {
  const snap = await collection()
    .where("userId", "==", userId)
    .limit(Math.min(Math.max(limit * 2, 10), 50))
    .get();

  const items = snap.docs.map((doc) => doc.data() as MeetingCallSession);
  items.sort((a, b) => (b.updatedAt || b.startedAt).localeCompare(a.updatedAt || a.startedAt));
  return items.slice(0, limit);
}

export async function listActiveUserCallSessions(userId: string): Promise<MeetingCallSession[]> {
  const all = await listUserCallSessions(userId, 20);
  return all.filter((s) => isCallSessionLive(s.status));
}

export async function updateCallSession(
  sessionId: string,
  patch: Partial<Omit<MeetingCallSession, "id" | "userId">>
): Promise<MeetingCallSession | null> {
  const ref = collection().doc(sessionId);
  const now = new Date().toISOString();
  const updatePayload = { ...patch, updatedAt: now };
  await ref.set(updatePayload, { merge: true });
  const snap = await ref.get();
  return snap.exists ? (snap.data() as MeetingCallSession) : null;
}

export async function appendCallTurn(
  session: MeetingCallSession,
  turn: Omit<MeetingTurn, "order">
): Promise<MeetingCallSession> {
  const nextOrder =
    session.publicTurns.length > 0
      ? session.publicTurns[session.publicTurns.length - 1].order + 1
      : 1;
  const cleanedText = turn.text.trim().slice(0, 4000);
  if (!cleanedText) return session;
  const nextTurn: MeetingTurn = {
    order: nextOrder,
    speaker: turn.speaker.trim().slice(0, 60) || "Participant",
    text: cleanedText,
    startMs: Math.max(0, Math.floor(turn.startMs)),
  };
  const nextTurns = [...session.publicTurns, nextTurn].slice(-MAX_STORED_TURNS);
  const updated = await updateCallSession(session.id, { publicTurns: nextTurns });
  return updated ?? { ...session, publicTurns: nextTurns };
}

export async function appendPrivateCopilotCards(
  session: MeetingCallSession,
  cards: CopilotCard[]
): Promise<MeetingCallSession> {
  if (cards.length === 0) return session;
  const existingIds = new Set(session.privateCopilotCards.map((c) => c.id));
  const merged = [
    ...cards.filter((c) => !existingIds.has(c.id)),
    ...session.privateCopilotCards,
  ].slice(0, MAX_COPILOT_CARDS);
  const updated = await updateCallSession(session.id, { privateCopilotCards: merged });
  return updated ?? { ...session, privateCopilotCards: merged };
}

export async function appendBackgroundAction(
  session: MeetingCallSession,
  action: BackgroundActionResult
): Promise<MeetingCallSession> {
  const merged = [action, ...session.backgroundActions].slice(0, MAX_BACKGROUND_ACTIONS);
  const updated = await updateCallSession(session.id, { backgroundActions: merged });
  return updated ?? { ...session, backgroundActions: merged };
}

export async function appendSpokenUtterance(
  session: MeetingCallSession,
  utterance: SpokenCallUtterance,
  nextStatus?: CallSessionStatus
): Promise<MeetingCallSession> {
  const merged = [utterance, ...session.spokenHistory].slice(0, MAX_SPOKEN_HISTORY);
  const updated = await updateCallSession(session.id, {
    spokenHistory: merged,
    ...(nextStatus ? { status: nextStatus } : {}),
  });
  return updated ?? { ...session, spokenHistory: merged };
}

export async function finalizeCallSession(
  sessionId: string,
  summary: MeetingSummary | null
): Promise<MeetingCallSession | null> {
  const now = new Date().toISOString();
  return updateCallSession(sessionId, {
    status: "ended",
    endedAt: now,
    summary,
  });
}
