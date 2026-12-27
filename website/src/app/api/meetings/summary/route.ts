import { NextRequest, NextResponse } from "next/server";

import { aiCompletionService } from "@/lib/ai/model-router";
import { chatRateLimitHeaders, checkChatRateLimit } from "@/lib/chat/rate-limit";
import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { requireAuth } from "@/lib/firebase/middleware";
import {
  MEETING_SUMMARY_SYSTEM,
  MeetingValidationError,
  normalizeTurns,
  parseMeetingSummary,
  turnsToTranscript,
} from "@/lib/meetings/meeting-model";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";
export const maxDuration = 90;

const log = createServerLogger("MeetingSummaryApi");
const PRIVATE = { "Cache-Control": "private, no-store" };
/** About 60k tokens of transcript; longer meetings are summarised from their start and end. */
const MAX_PROMPT_CHARS = 200_000;

function fitTranscript(transcript: string) {
  if (transcript.length <= MAX_PROMPT_CHARS) return transcript;
  const half = Math.floor(MAX_PROMPT_CHARS / 2);
  return `${transcript.slice(0, half)}\n[... middle of the meeting omitted ...]\n${transcript.slice(-half)}`;
}

/**
 * Writes the notes (overview, key points, decisions, action items) for a
 * transcript. Meeting notes live only on the user's device, so the desktop app
 * sends the transcript with the request and keeps the result itself. This route
 * reads nothing from, and saves nothing to, the cloud.
 */
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const rate = await checkChatRateLimit(`meeting-summary:${auth.user.uid}`);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again shortly." },
      { status: 429, headers: { ...PRIVATE, ...chatRateLimitHeaders(rate) } }
    );
  }

  try {
    const body = await readJsonRecord(request);
    const turns = normalizeTurns(body.turns);
    if (turns.length === 0) {
      return NextResponse.json(
        { error: "There is no transcript to summarise yet." },
        { status: 422, headers: PRIVATE }
      );
    }

    const result = await aiCompletionService.generateText({
      task: "summary",
      routingMode: "fast",
      userId: auth.user.uid,
      system: MEETING_SUMMARY_SYSTEM,
      prompt: `<transcript>\n${fitTranscript(turnsToTranscript(turns))}\n</transcript>`,
      maxOutputTokens: 2_500,
      temperature: 0.2,
      timeoutMs: 75_000,
      disableProviderReasoning: true,
    });
    const summary = result.aiUnavailable ? null : parseMeetingSummary(result.text);
    if (!summary) {
      log.warn("Meeting summary parse failed", { rawPreview: result.text.slice(0, 300) });
      return NextResponse.json(
        { error: "Could not write the notes right now. Try again shortly." },
        { status: 503, headers: PRIVATE }
      );
    }
    return NextResponse.json({ summary }, { headers: PRIVATE });
  } catch (error) {
    if (error instanceof MeetingValidationError || isRequestBodyError(error)) {
      return NextResponse.json(
        { error: error.message },
        { status: error instanceof MeetingValidationError ? error.status : 400, headers: PRIVATE }
      );
    }
    log.error("Failed to summarise meeting:", error);
    return NextResponse.json({ error: "Failed to write the notes." }, { status: 500, headers: PRIVATE });
  }
}
