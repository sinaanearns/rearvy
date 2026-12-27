import { NextRequest, NextResponse } from "next/server";

import { aiCompletionService } from "@/lib/ai/model-router";
import { chatRateLimitHeaders, checkChatRateLimit } from "@/lib/chat/rate-limit";
import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { requireAuth } from "@/lib/firebase/middleware";
import {
  MEETING_QA_SYSTEM,
  MeetingValidationError,
  normalizeTurns,
  turnsToTranscript,
} from "@/lib/meetings/meeting-model";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";
export const maxDuration = 90;

const log = createServerLogger("MeetingAskApi");
const PRIVATE = { "Cache-Control": "private, no-store" };
const MAX_PROMPT_CHARS = 200_000;
const MAX_QUESTION_CHARS = 2_000;

function fitTranscript(transcript: string) {
  if (transcript.length <= MAX_PROMPT_CHARS) return transcript;
  const half = Math.floor(MAX_PROMPT_CHARS / 2);
  return `${transcript.slice(0, half)}\n[... middle of the meeting omitted ...]\n${transcript.slice(-half)}`;
}

/**
 * Answers questions about a meeting grounded directly in its transcript and summary.
 * Meeting notes live on the user's device, so turns are sent with the request.
 */
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const rate = await checkChatRateLimit(`meeting-ask:${auth.user.uid}`);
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
        { error: "There is no transcript to answer questions about." },
        { status: 422, headers: PRIVATE }
      );
    }

    const question = typeof body.question === "string" ? body.question.trim().slice(0, MAX_QUESTION_CHARS) : "";
    if (!question) {
      return NextResponse.json(
        { error: "Please enter a question about this meeting." },
        { status: 400, headers: PRIVATE }
      );
    }

    let historyContext = "";
    if (Array.isArray(body.history) && body.history.length > 0) {
      const recent = body.history.slice(-6).filter(
        (m): m is { role: "user" | "assistant"; content: string } =>
          Boolean(m && typeof m === "object" && typeof m.content === "string" && (m.role === "user" || m.role === "assistant"))
      );
      if (recent.length > 0) {
        historyContext = `<recent_qa_history>\n${recent
          .map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.content.slice(0, 500)}`)
          .join("\n")}\n</recent_qa_history>`;
      }
    }

    const summaryBlock =
      body.summary && typeof body.summary === "object"
        ? `<meeting_summary>\n${JSON.stringify(body.summary, null, 2).slice(0, 10_000)}\n</meeting_summary>`
        : "";

    const userPrompt = [
      summaryBlock,
      `<transcript>\n${fitTranscript(turnsToTranscript(turns))}\n</transcript>`,
      historyContext,
      `User Question: ${question}`,
    ]
      .filter(Boolean)
      .join("\n\n");

    const result = await aiCompletionService.generateText({
      task: "chat_assistant",
      routingMode: "fast",
      userId: auth.user.uid,
      system: MEETING_QA_SYSTEM,
      prompt: userPrompt,
      maxOutputTokens: 1_500,
      temperature: 0.3,
      timeoutMs: 60_000,
      disableProviderReasoning: true,
    });

    if (result.aiUnavailable || !result.text) {
      return NextResponse.json(
        { error: "Could not answer the question right now. Try again shortly." },
        { status: 503, headers: PRIVATE }
      );
    }

    return NextResponse.json({ answer: result.text.trim() }, { headers: PRIVATE });
  } catch (error) {
    if (error instanceof MeetingValidationError || isRequestBodyError(error)) {
      return NextResponse.json(
        { error: error.message },
        { status: error instanceof MeetingValidationError ? error.status : 400, headers: PRIVATE }
      );
    }
    log.error("Failed to answer question about meeting:", error);
    return NextResponse.json({ error: "Failed to answer the question." }, { status: 500, headers: PRIVATE });
  }
}
