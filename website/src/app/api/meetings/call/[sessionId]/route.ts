import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { chatRateLimitHeaders, checkChatRateLimit } from "@/lib/chat/rate-limit";
import { requireAuth } from "@/lib/firebase/middleware";
import {
  getMeetingBotCapabilities,
  resolveMeetingBotProvider,
} from "@/lib/meetings/call-presence/provider";
import { getOwnedCallSession, updateCallSession } from "@/lib/meetings/call-presence/store";
import {
  isCallSessionLive,
  normalizeBotDisplayName,
  normalizePresenceMode,
  normalizeVoiceMode,
  parseMeetingUrl,
  requiresBotOnCall,
} from "@/lib/meetings/call-presence/types";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";
export const maxDuration = 25;

const log = createServerLogger("MeetingsCallSessionApi");
const PRIVATE = { "Cache-Control": "private, no-store" };

function buildWebhookUrl(request: NextRequest): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim() || process.env.VERCEL_URL?.trim();
  if (configured) {
    const base = configured.startsWith("http") ? configured : `https://${configured}`;
    return `${base.replace(/\/+$/, "")}/api/meetings/call/webhook`;
  }
  return `${request.nextUrl.origin.replace(/\/+$/, "")}/api/meetings/call/webhook`;
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ sessionId: string }> }
) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const { sessionId } = await context.params;
  let session = await getOwnedCallSession(auth.user.uid, sessionId);
  if (!session) {
    return NextResponse.json({ error: "Call session not found." }, { status: 404, headers: PRIVATE });
  }

  // Opportunistically refresh remote bot status when a bot is active.
  if (
    session.providerBotId &&
    session.provider !== "background_only" &&
    isCallSessionLive(session.status)
  ) {
    const provider = resolveMeetingBotProvider(session.provider);
    if (provider) {
      try {
        const remote = await provider.getStatus(session.providerBotId);
        if (remote.status !== session.status) {
          session = (await updateCallSession(session.id, { status: remote.status })) ?? session;
        }
      } catch (error) {
        log.warn("Provider status poll failed (using cached state):", error);
      }
    }
  }

  return NextResponse.json(
    {
      session,
      capabilities: getMeetingBotCapabilities(),
    },
    { headers: PRIVATE }
  );
}

/**
 * Live mid-call controls:
 * - Switch presenceMode seamlessly: background_anonymous <-> both <-> on_call
 * - Toggle voiceMode: muted_until_asked <-> wake_word_active
 * - Update botDisplayName or attach a meetingUrl when elevating to visible call
 */
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ sessionId: string }> }
) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const rate = await checkChatRateLimit(`meetings-call-patch:${auth.user.uid}`);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again shortly." },
      { status: 429, headers: { ...PRIVATE, ...chatRateLimitHeaders(rate) } }
    );
  }

  const { sessionId } = await context.params;
  let session = await getOwnedCallSession(auth.user.uid, sessionId);
  if (!session) {
    return NextResponse.json({ error: "Call session not found." }, { status: 404, headers: PRIVATE });
  }

  try {
    const body = await readJsonRecord(request);
    const nextPresenceMode =
      body.presenceMode !== undefined
        ? normalizePresenceMode(body.presenceMode, session.presenceMode)
        : session.presenceMode;
    const nextVoiceMode =
      body.voiceMode !== undefined
        ? normalizeVoiceMode(body.voiceMode, session.voiceMode)
        : session.voiceMode;
    const nextBotName =
      body.botDisplayName !== undefined
        ? normalizeBotDisplayName(body.botDisplayName)
        : session.botDisplayName;

    const parsedIncomingUrl =
      body.meetingUrl !== undefined ? parseMeetingUrl(body.meetingUrl) : null;
    const effectiveUrl = parsedIncomingUrl?.url ?? session.meetingUrl;
    const effectivePlatform = parsedIncomingUrl?.platform ?? session.platform;

    let notice: string | null = null;
    const patch: Parameters<typeof updateCallSession>[1] = {
      presenceMode: nextPresenceMode,
      voiceMode: nextVoiceMode,
      botDisplayName: nextBotName,
      meetingUrl: effectiveUrl,
      platform: effectivePlatform,
    };

    // Case 1: Switching DOWN to pure silent background -> leave visible bot cleanly.
    if (nextPresenceMode === "background_anonymous" && session.providerBotId) {
      const provider = resolveMeetingBotProvider(session.provider);
      if (provider) {
        await provider.leaveCall(session.providerBotId).catch((err) => {
          log.warn("Error leaving bot during switch to background_anonymous:", err);
        });
      }
      patch.providerBotId = null;
      patch.provider = "background_only";
      patch.status = "background_active";
      notice = "Maria (Rearvy) left the visible call and is now working silently in the background.";
    }

    // Case 2: Switching UP to on_call or both when no visible bot is connected yet.
    if (requiresBotOnCall(nextPresenceMode) && !session.providerBotId) {
      if (!effectiveUrl) {
        return NextResponse.json(
          { error: "Provide a valid Google Meet, Zoom, or Teams link to join the visible call." },
          { status: 400, headers: PRIVATE }
        );
      }
      const provider = resolveMeetingBotProvider();
      if (!provider) {
        if (nextPresenceMode === "on_call") {
          return NextResponse.json(
            {
              error:
                "No visible call bot provider is configured yet (set ATTENDEE_API_URL + ATTENDEE_API_KEY or RECALL_API_KEY).",
              capabilities: getMeetingBotCapabilities(),
            },
            { status: 422, headers: PRIVATE }
          );
        }
        patch.status = "background_active";
        notice =
          "Kept Silent Background active. Configure ATTENDEE_API_URL + ATTENDEE_API_KEY or RECALL_API_KEY to also join the visible call.";
      } else {
        const joined = await provider.joinCall({
          sessionId: session.id,
          meetingUrl: effectiveUrl,
          botDisplayName: nextBotName,
          webhookUrl: buildWebhookUrl(request),
          announceInChat: session.announceInChat,
        });
        patch.provider = joined.provider;
        patch.providerBotId = joined.providerBotId;
        patch.status = joined.status;
        patch.lastError = null;
        notice = `${nextBotName} is joining the call now.`;
      }
    }

    session = (await updateCallSession(session.id, patch)) ?? session;
    return NextResponse.json(
      {
        session,
        notice,
        capabilities: getMeetingBotCapabilities(),
      },
      { headers: PRIVATE }
    );
  } catch (error) {
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error.message }, { status: 400, headers: PRIVATE });
    }
    log.error("Failed to update call session:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not update call session." },
      { status: 500, headers: PRIVATE }
    );
  }
}
