import { NextRequest, NextResponse } from "next/server";

import { aiCompletionService } from "@/lib/ai/model-router";
import { selectRelevantMemories, type MemoryContext } from "@/lib/ai/system-prompt";
import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { chatRateLimitHeaders, checkChatRateLimit } from "@/lib/chat/rate-limit";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { MeetingValidationError } from "@/lib/meetings/meeting-model";
import {
  MEETING_COPILOT_SYSTEM,
  buildCopilotPrompt,
  copilotMemoryQuery,
  normalizeCopilotRequest,
  parseCopilotCards,
} from "@/lib/meetings/meeting-copilot";
import { readPromptMemoryCandidates } from "@/lib/memory-store";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";
export const maxDuration = 30;

const log = createServerLogger("MeetingCopilotApi");
const PRIVATE = { "Cache-Control": "private, no-store" };
/** Business notes are bounded (AGENTS.md: K=5) to keep each live check cheap. */
const NOTES_K = 5;

/**
 * One live check for the silent copilot. The recorder sends the latest turns;
 * the reply is zero to two private cards, built from the transcript and the
 * owner's own saved business notes. Nothing is stored.
 */
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const rate = await checkChatRateLimit(`meeting-copilot:${auth.user.uid}`);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again shortly." },
      { status: 429, headers: { ...PRIVATE, ...chatRateLimitHeaders(rate) } }
    );
  }

  try {
    const body = await readJsonRecord(request);
    const input = normalizeCopilotRequest(body);
    if (input.turns.length === 0) return NextResponse.json({ cards: [] }, { headers: PRIVATE });

    // Notes are optional context; a failed read must not stop the copilot.
    let businessNotes: string[] = [];
    try {
      const snapshot = await readPromptMemoryCandidates(adminDb, auth.user.uid);
      const memories = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }) as MemoryContext);
      businessNotes = selectRelevantMemories(memories, copilotMemoryQuery(input.turns), NOTES_K)
        .map((memory) => memory.content || "")
        .filter(Boolean);
    } catch (error) {
      log.warn("Could not read business notes for the copilot:", error);
    }

    const result = await aiCompletionService.generateText({
      task: "chat_assistant",
      routingMode: "fast",
      userId: auth.user.uid,
      system: MEETING_COPILOT_SYSTEM,
      prompt: buildCopilotPrompt({ ...input, businessNotes }),
      maxOutputTokens: 900,
      temperature: 0.2,
      timeoutMs: 12_000,
      disableProviderReasoning: true,
    });

    const lastOrder = input.turns[input.turns.length - 1].order;
    const cards = result.aiUnavailable || !result.text ? [] : parseCopilotCards(result.text, lastOrder);
    return NextResponse.json({ cards }, { headers: PRIVATE });
  } catch (error) {
    if (error instanceof MeetingValidationError || isRequestBodyError(error)) {
      return NextResponse.json(
        { error: error.message },
        { status: error instanceof MeetingValidationError ? error.status : 400, headers: PRIVATE }
      );
    }
    log.error("Copilot check failed:", error);
    return NextResponse.json({ error: "The copilot could not check this moment." }, { status: 500, headers: PRIVATE });
  }
}
