import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { chatRateLimitHeaders, checkChatRateLimit } from "@/lib/chat/rate-limit";
import { requireAuth } from "@/lib/firebase/middleware";
import { generatePublicCallReply } from "@/lib/meetings/call-presence/brain";
import {
  resolveMeetingBotProvider,
  synthesizeMariaSpeechMp3Base64,
} from "@/lib/meetings/call-presence/provider";
import {
  appendCallTurn,
  appendSpokenUtterance,
  getOwnedCallSession,
  updateCallSession,
} from "@/lib/meetings/call-presence/store";
import type { SpokenCallUtterance } from "@/lib/meetings/call-presence/types";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";
export const maxDuration = 30;

const log = createServerLogger("MeetingsCallSpeakApi");
const PRIVATE = { "Cache-Control": "private, no-store" };

/**
 * Triggers Maria (Rearvy) to speak aloud (or post to call chat) on the live call.
 * Enforces the Public-Call vs. Private-Owner Firewall: private copilot cards or
 * background actions are ONLY promoted when explicitly selected by the owner.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ sessionId: string }> }
) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const rate = await checkChatRateLimit(`meetings-call-speak:${auth.user.uid}`);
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
    const directText = typeof body.text === "string" ? body.text.trim() : "";
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    const promoteCardId = typeof body.promoteCardId === "string" ? body.promoteCardId.trim() : "";
    const promoteActionId =
      typeof body.promoteActionId === "string" ? body.promoteActionId.trim() : "";
    const deliverViaPreference = body.deliverVia === "chat" ? "chat" : "audio";

    let explicitApprovedContext: string | null = null;
    let trigger: SpokenCallUtterance["trigger"] = "manual";

    if (promoteCardId) {
      const card = session.privateCopilotCards.find((c) => c.id === promoteCardId);
      if (!card) {
        return NextResponse.json(
          { error: "Private copilot card not found." },
          { status: 404, headers: PRIVATE }
        );
      }
      explicitApprovedContext = `${card.title}: ${card.body}`;
      trigger = "promoted_card";
    } else if (promoteActionId) {
      const action = session.backgroundActions.find((a) => a.id === promoteActionId);
      if (!action) {
        return NextResponse.json(
          { error: "Private background note not found." },
          { status: 404, headers: PRIVATE }
        );
      }
      explicitApprovedContext = action.answer;
      trigger = "promoted_card";
    }

    if (!directText && !prompt && !explicitApprovedContext) {
      return NextResponse.json(
        { error: "Provide text, a prompt, or a private card to promote." },
        { status: 400, headers: PRIVATE }
      );
    }

    const spokenText =
      directText && !prompt && !explicitApprovedContext
        ? directText.slice(0, 1200)
        : await generatePublicCallReply({
            userId: auth.user.uid,
            session,
            prompt:
              prompt ||
              "Share this approved point clearly and concisely with the people on the call.",
            explicitApprovedContext,
          });

    let deliveredVia: SpokenCallUtterance["deliveredVia"] = "queued";
    let deliveryNotice: string | null = null;

    if (session.providerBotId && session.provider !== "background_only") {
      const provider = resolveMeetingBotProvider(session.provider);
      if (provider) {
        if (deliverViaPreference === "chat") {
          await provider.sendChatMessage(session.providerBotId, spokenText);
          deliveredVia = "chat";
        } else {
          const mp3 = await synthesizeMariaSpeechMp3Base64(spokenText);
          if (mp3) {
            try {
              await provider.speakAudio(session.providerBotId, mp3);
              deliveredVia = "audio";
            } catch (audioErr) {
              log.warn("Audio output failed; falling back to call chat:", audioErr);
              await provider.sendChatMessage(session.providerBotId, spokenText);
              deliveredVia = "chat";
              deliveryNotice = "Audio playback failed, so Maria posted the message to call chat.";
            }
          } else {
            await provider.sendChatMessage(session.providerBotId, spokenText);
            deliveredVia = "chat";
            deliveryNotice =
              "Voice TTS is not configured (set OPENAI_API_KEY or ELEVENLABS_API_KEY), so Maria posted to call chat instead.";
          }
        }
      }
    } else {
      deliveryNotice =
        "Drafted Maria's line (silent background mode — no visible call bot connected to play audio).";
    }

    if (promoteActionId) {
      const nextActions = session.backgroundActions.map((a) =>
        a.id === promoteActionId ? { ...a, promotedToCall: true } : a
      );
      session = (await updateCallSession(session.id, { backgroundActions: nextActions })) ?? session;
    }

    const utterance: SpokenCallUtterance = {
      id: randomUUID().replace(/-/g, ""),
      text: spokenText,
      trigger,
      deliveredVia,
      createdAt: new Date().toISOString(),
    };

    session = await appendSpokenUtterance(session, utterance);
    const elapsedMs = Math.max(0, Date.now() - new Date(session.startedAt).getTime());
    session = await appendCallTurn(session, {
      speaker: session.botDisplayName,
      text: spokenText,
      startMs: elapsedMs,
    });

    return NextResponse.json(
      {
        session,
        utterance,
        notice: deliveryNotice,
      },
      { headers: PRIVATE }
    );
  } catch (error) {
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error.message }, { status: 400, headers: PRIVATE });
    }
    log.error("Speak request failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not deliver Maria's reply." },
      { status: 500, headers: PRIVATE }
    );
  }
}
