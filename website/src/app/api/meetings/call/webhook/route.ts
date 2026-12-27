import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

import {
  generatePrivateCopilotCardsForCall,
  generatePublicCallReply,
  summarizeCallSession,
} from "@/lib/meetings/call-presence/brain";
import {
  resolveMeetingBotProvider,
  synthesizeMariaSpeechMp3Base64,
  verifyWebhookSignature,
} from "@/lib/meetings/call-presence/provider";
import {
  appendCallTurn,
  appendPrivateCopilotCards,
  appendSpokenUtterance,
  finalizeCallSession,
  findCallSessionByProviderBotId,
  updateCallSession,
} from "@/lib/meetings/call-presence/store";
import {
  detectMariaWakeWord,
  requiresBotOnCall,
  runsPrivateBackground,
  type CallSessionStatus,
  type SpokenCallUtterance,
} from "@/lib/meetings/call-presence/types";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";
export const maxDuration = 30;

const log = createServerLogger("MeetingsCallWebhookApi");
const WAKE_WORD_COOLDOWN_MS = 8_000;

function extractSignatureHeader(request: NextRequest): string | null {
  return (
    request.headers.get("x-rearvy-signature") ||
    request.headers.get("x-attendee-signature") ||
    request.headers.get("x-recall-signature") ||
    request.headers.get("x-webhook-signature")
  );
}

function mapStateEvent(raw: string | undefined): CallSessionStatus | null {
  if (!raw) return null;
  const s = raw.toLowerCase();
  if (s.includes("wait")) return "in_waiting_room";
  if (s.includes("join") || s.includes("launch")) return "joining";
  if (s.includes("in_call") || s.includes("recording") || s.includes("joined")) return "in_call";
  if (s.includes("leav")) return "leaving";
  if (s.includes("done") || s.includes("end") || s.includes("complete")) return "ended";
  if (s.includes("fail") || s.includes("error") || s.includes("fatal")) return "failed";
  return null;
}

function extractTranscriptFromPayload(payload: Record<string, unknown>): {
  speaker: string;
  text: string;
  startMs: number;
} | null {
  const data = (payload.data && typeof payload.data === "object"
    ? payload.data
    : payload) as Record<string, unknown>;

  // Attendee shape: { speaker_name, transcription: { transcript }, timestamp_ms }
  const transcription = data.transcription as Record<string, unknown> | undefined;
  if (typeof transcription?.transcript === "string" && transcription.transcript.trim()) {
    return {
      speaker:
        typeof data.speaker_name === "string" && data.speaker_name.trim()
          ? data.speaker_name.trim()
          : "Participant",
      text: transcription.transcript.trim(),
      startMs:
        typeof data.timestamp_ms === "number" && Number.isFinite(data.timestamp_ms)
          ? Math.max(0, Math.floor(data.timestamp_ms))
          : 0,
    };
  }

  // Recall.ai shape: { data: { participant: { name }, words: [{ text, start_timestamp: { relative } }] } }
  const inner = (data.data && typeof data.data === "object"
    ? data.data
    : data) as Record<string, unknown>;
  const words = Array.isArray(inner.words) ? inner.words : [];
  if (words.length > 0) {
    const text = words
      .map((w) => (w && typeof w === "object" ? String((w as Record<string, unknown>).text ?? "") : ""))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (!text) return null;
    const participant = inner.participant as Record<string, unknown> | undefined;
    const speaker =
      typeof participant?.name === "string" && participant.name.trim()
        ? participant.name.trim()
        : typeof inner.speaker === "string" && inner.speaker.trim()
          ? inner.speaker.trim()
          : "Participant";
    const firstWord = words[0] as Record<string, unknown> | undefined;
    const startTs = firstWord?.start_timestamp as Record<string, unknown> | undefined;
    const relSec = typeof startTs?.relative === "number" ? startTs.relative : 0;
    return { speaker, text, startMs: Math.max(0, Math.floor(relSec * 1000)) };
  }

  // Generic shape: { speaker, text }
  if (typeof data.text === "string" && data.text.trim()) {
    return {
      speaker:
        typeof data.speaker === "string" && data.speaker.trim()
          ? data.speaker.trim()
          : "Participant",
      text: data.text.trim(),
      startMs: typeof data.startMs === "number" ? Math.max(0, Math.floor(data.startMs)) : 0,
    };
  }

  return null;
}

function extractBotId(payload: Record<string, unknown>): string | null {
  if (typeof payload.bot_id === "string" && payload.bot_id.trim()) return payload.bot_id.trim();
  const data = payload.data as Record<string, unknown> | undefined;
  if (typeof data?.bot_id === "string" && data.bot_id.trim()) return data.bot_id.trim();
  const bot = data?.bot as Record<string, unknown> | undefined;
  if (typeof bot?.id === "string" && bot.id.trim()) return bot.id.trim();
  return null;
}

/**
 * Signed webhook receiver for Attendee and Recall.ai real-time bot events
 * (state changes + live speaker-attributed transcripts).
 */
export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  const secret = process.env.MEETING_BOT_WEBHOOK_SECRET;
  const sig = extractSignatureHeader(request);

  if (!verifyWebhookSignature(rawBody, sig, secret)) {
    return NextResponse.json({ error: "Invalid webhook signature." }, { status: 401 });
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const providerBotId = extractBotId(payload);
  if (!providerBotId) {
    return NextResponse.json({ ok: true, ignored: "missing_bot_id" });
  }

  let session = await findCallSessionByProviderBotId(providerBotId);
  if (!session) {
    return NextResponse.json({ ok: true, ignored: "unknown_bot" });
  }

  const eventType = String(payload.trigger || payload.event || "").toLowerCase();
  const data = (payload.data && typeof payload.data === "object"
    ? payload.data
    : {}) as Record<string, unknown>;

  // 1. State change events
  if (eventType.includes("state") || eventType.includes("status")) {
    const rawState =
      typeof data.new_state === "string"
        ? data.new_state
        : typeof (data.status as Record<string, unknown> | undefined)?.code === "string"
          ? String((data.status as Record<string, unknown>).code)
          : typeof data.state === "string"
            ? data.state
            : undefined;
    const mapped = mapStateEvent(rawState);
    if (mapped) {
      if (mapped === "ended") {
        const summary =
          session.summary ??
          (await summarizeCallSession({ userId: session.userId, session }).catch(() => null));
        await finalizeCallSession(session.id, summary);
      } else {
        await updateCallSession(session.id, { status: mapped });
      }
    }
    return NextResponse.json({ ok: true, event: "state_updated" });
  }

  // 2. Live transcript turn events
  const turn = extractTranscriptFromPayload(payload);
  if (!turn) {
    return NextResponse.json({ ok: true, ignored: "no_transcript" });
  }

  // Prevent echo loop when Maria's own voice is picked up by captions
  const isMariaSpeaking =
    turn.speaker.toLowerCase().includes("maria") ||
    turn.speaker.toLowerCase() === session.botDisplayName.toLowerCase();

  session = await appendCallTurn(session, turn);

  if (isMariaSpeaking) {
    return NextResponse.json({ ok: true, event: "maria_turn_recorded" });
  }

  // 2a. Owner-private silent copilot lane (when presenceMode is "both" or "background_anonymous")
  if (runsPrivateBackground(session.presenceMode) && session.publicTurns.length % 3 === 0) {
    try {
      const cards = await generatePrivateCopilotCardsForCall({
        userId: session.userId,
        session,
      });
      if (cards.length > 0) {
        session = await appendPrivateCopilotCards(session, cards);
      }
    } catch (error) {
      log.warn("Background copilot generation failed on webhook turn:", error);
    }
  }

  // 2b. Wake-word voice participation ("Hey Maria, ..." / "Rearvy, ...")
  if (
    session.voiceMode === "wake_word_active" &&
    requiresBotOnCall(session.presenceMode) &&
    session.providerBotId &&
    session.provider !== "background_only"
  ) {
    const query = detectMariaWakeWord(turn.text);
    const lastSpokenMs = session.spokenHistory[0]
      ? new Date(session.spokenHistory[0].createdAt).getTime()
      : 0;
    const cooldownElapsed = Date.now() - lastSpokenMs >= WAKE_WORD_COOLDOWN_MS;

    if (query && cooldownElapsed) {
      try {
        const reply = await generatePublicCallReply({
          userId: session.userId,
          session,
          prompt: `${turn.speaker} asked you live on the call: "${query}"`,
        });

        const provider = resolveMeetingBotProvider(session.provider);
        if (provider && reply) {
          let deliveredVia: SpokenCallUtterance["deliveredVia"] = "chat";
          const mp3 = await synthesizeMariaSpeechMp3Base64(reply);
          if (mp3) {
            try {
              await provider.speakAudio(session.providerBotId, mp3);
              deliveredVia = "audio";
            } catch {
              await provider.sendChatMessage(session.providerBotId, reply);
              deliveredVia = "chat";
            }
          } else {
            await provider.sendChatMessage(session.providerBotId, reply);
            deliveredVia = "chat";
          }

          await appendSpokenUtterance(session, {
            id: randomUUID().replace(/-/g, ""),
            text: reply,
            trigger: "wake_word",
            deliveredVia,
            createdAt: new Date().toISOString(),
          });
        }
      } catch (error) {
        log.error("Wake-word live reply failed:", error);
      }
    }
  }

  return NextResponse.json({ ok: true, event: "transcript_processed" });
}
