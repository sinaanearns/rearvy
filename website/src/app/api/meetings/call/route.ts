import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { chatRateLimitHeaders, checkChatRateLimit } from "@/lib/chat/rate-limit";
import { requireAuth } from "@/lib/firebase/middleware";
import {
  getMeetingBotCapabilities,
  resolveMeetingBotProvider,
} from "@/lib/meetings/call-presence/provider";
import {
  createCallSession,
  listUserCallSessions,
  updateCallSession,
} from "@/lib/meetings/call-presence/store";
import {
  initialsForAttendee,
  normalizeBotDisplayName,
  normalizePresenceMode,
  normalizeVoiceMode,
  parseMeetingUrl,
  requiresBotOnCall,
  type CallAttendee,
  type CallPlatform,
} from "@/lib/meetings/call-presence/types";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";
export const maxDuration = 30;

const log = createServerLogger("MeetingsCallApi");
const PRIVATE = { "Cache-Control": "private, no-store" };

function buildWebhookUrl(request: NextRequest): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim() || process.env.VERCEL_URL?.trim();
  if (configured) {
    const base = configured.startsWith("http") ? configured : `https://${configured}`;
    return `${base.replace(/\/+$/, "")}/api/meetings/call/webhook`;
  }
  const origin = request.nextUrl.origin;
  return `${origin.replace(/\/+$/, "")}/api/meetings/call/webhook`;
}

function normalizeAttendees(raw: unknown): CallAttendee[] {
  if (!Array.isArray(raw)) return [];
  const list: CallAttendee[] = [];
  for (const item of raw.slice(0, 16)) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const name = typeof rec.name === "string" ? rec.name.trim().slice(0, 80) : "";
    const email = typeof rec.email === "string" ? rec.email.trim().slice(0, 120) : null;
    if (!name && !email) continue;
    const display = name || email?.split("@")[0] || "Guest";
    list.push({
      name: display,
      email,
      initials:
        typeof rec.initials === "string" && rec.initials.trim()
          ? rec.initials.trim().slice(0, 2).toUpperCase()
          : initialsForAttendee(display),
    });
  }
  return list;
}

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const rate = await checkChatRateLimit(`meetings-call-list:${auth.user.uid}`);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again shortly." },
      { status: 429, headers: { ...PRIVATE, ...chatRateLimitHeaders(rate) } }
    );
  }

  const sessions = await listUserCallSessions(auth.user.uid, 20);
  return NextResponse.json(
    {
      sessions,
      capabilities: getMeetingBotCapabilities(),
    },
    { headers: PRIVATE }
  );
}

/**
 * Adds Maria (Rearvy) to a call in one of three modes:
 * - "on_call": visible call participant
 * - "background_anonymous": silent owner-private background copilot
 * - "both": visible participant + silent owner-private background lane
 */
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const rate = await checkChatRateLimit(`meetings-call-start:${auth.user.uid}`);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again shortly." },
      { status: 429, headers: { ...PRIVATE, ...chatRateLimitHeaders(rate) } }
    );
  }

  try {
    const body = await readJsonRecord(request);
    const presenceMode = normalizePresenceMode(body.presenceMode, "both");
    const voiceMode = normalizeVoiceMode(body.voiceMode, "muted_until_asked");
    const botDisplayName = normalizeBotDisplayName(body.botDisplayName);
    const title =
      typeof body.title === "string" && body.title.trim()
        ? body.title.trim().slice(0, 160)
        : "Live Call";
    const calendarEventId =
      typeof body.calendarEventId === "string" && body.calendarEventId.trim()
        ? body.calendarEventId.trim().slice(0, 160)
        : null;
    const announceInChat = body.announceInChat !== false;
    const maxDurationMinutes =
      typeof body.maxDurationMinutes === "number" ? body.maxDurationMinutes : 120;
    const scheduledStartAt =
      typeof body.scheduledStartAt === "string" ? body.scheduledStartAt.trim() : null;
    const attendees = normalizeAttendees(body.attendees);

    const parsedUrl = parseMeetingUrl(body.meetingUrl);
    if (requiresBotOnCall(presenceMode) && !parsedUrl) {
      return NextResponse.json(
        {
          error:
            "Enter a valid HTTPS Google Meet, Zoom, or Microsoft Teams link to add Maria (Rearvy) to a call.",
        },
        { status: 400, headers: PRIVATE }
      );
    }

    const platform: CallPlatform = parsedUrl?.platform ?? "local";
    const capabilities = getMeetingBotCapabilities();
    const provider = requiresBotOnCall(presenceMode) ? resolveMeetingBotProvider() : null;

    // Pure visible on-call requires a configured bot provider (Attendee or Recall.ai).
    if (presenceMode === "on_call" && !provider) {
      return NextResponse.json(
        {
          error:
            "On-call bot provider is not configured yet. Set ATTENDEE_API_URL + ATTENDEE_API_KEY (self-hosted) or RECALL_API_KEY, or switch to Silent Background mode.",
          capabilities,
        },
        { status: 422, headers: PRIVATE }
      );
    }

    // Create the session record first so we can pass its ID in bot metadata.
    const initialStatus =
      presenceMode === "background_anonymous" || !provider ? "background_active" : "joining";

    let session = await createCallSession({
      userId: auth.user.uid,
      calendarEventId,
      meetingUrl: parsedUrl?.url ?? null,
      platform,
      title,
      attendees,
      botDisplayName,
      presenceMode,
      voiceMode,
      status: initialStatus,
      provider: provider ? provider.id : "background_only",
      announceInChat,
      maxDurationMinutes,
      scheduledStartAt,
    });

    let notice: string | null = null;

    if (requiresBotOnCall(presenceMode) && parsedUrl) {
      if (!provider) {
        notice =
          "Maria (Rearvy) is active in Silent Background mode. Configure ATTENDEE_API_URL + ATTENDEE_API_KEY or RECALL_API_KEY to also have her visibly join the call.";
      } else {
        try {
          const joined = await provider.joinCall({
            sessionId: session.id,
            meetingUrl: parsedUrl.url,
            botDisplayName,
            webhookUrl: buildWebhookUrl(request),
            announceInChat,
          });
          session =
            (await updateCallSession(session.id, {
              provider: joined.provider,
              providerBotId: joined.providerBotId,
              status: joined.status,
              lastError: null,
            })) ?? session;
        } catch (joinError) {
          const errMessage =
            joinError instanceof Error ? joinError.message : "Could not connect Maria (Rearvy) to the call.";
          log.error("Bot joinCall failed:", joinError);

          if (presenceMode === "both") {
            session =
              (await updateCallSession(session.id, {
                status: "background_active",
                provider: "background_only",
                lastError: errMessage,
              })) ?? session;
            notice = `Could not join the visible call (${errMessage}), so Maria (Rearvy) kept Silent Background mode running for you.`;
          } else {
            await updateCallSession(session.id, { status: "failed", lastError: errMessage });
            return NextResponse.json(
              { error: errMessage, sessionId: session.id, capabilities },
              { status: 502, headers: PRIVATE }
            );
          }
        }
      }
    }

    return NextResponse.json(
      {
        session,
        notice,
        capabilities,
      },
      { status: 201, headers: PRIVATE }
    );
  } catch (error) {
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error.message }, { status: 400, headers: PRIVATE });
    }
    log.error("Failed to start Maria call session:", error);
    return NextResponse.json(
      { error: "Could not start Maria (Rearvy) for this call." },
      { status: 500, headers: PRIVATE }
    );
  }
}
