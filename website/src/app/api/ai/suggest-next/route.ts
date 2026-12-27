import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { aiCompletionService } from "@/lib/ai/model-router";
import {
  NEXT_SUGGESTION_MAX_OUTPUT_TOKENS,
  NEXT_SUGGESTION_SYSTEM_PROMPT,
  NEXT_SUGGESTION_TIMEOUT_MS,
  NextSuggestionRequestSchema,
  buildNextSuggestionPrompt,
  parseNextSuggestion,
} from "@/lib/ai/next-suggestion";
import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { checkChatRateLimit, chatRateLimitHeaders } from "@/lib/chat/rate-limit";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";

const log = createServerLogger("SuggestNextApi");
const NO_STORE = { "Cache-Control": "no-store" };

/** A cheap, fast guess at the user's next message. A miss returns no suggestion, never an error page. */
export async function POST(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  let turns;
  try {
    const parsed = NextSuggestionRequestSchema.safeParse(await readJsonRecord(request));
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid conversation." }, { status: 400, headers: NO_STORE });
    }
    turns = parsed.data.turns;
  } catch (err) {
    if (isRequestBodyError(err)) {
      return NextResponse.json({ error: err.message }, { status: 400, headers: NO_STORE });
    }
    throw err;
  }

  const rateLimit = await checkChatRateLimit(user.uid);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { suggestion: null },
      { status: 429, headers: { ...chatRateLimitHeaders(rateLimit), ...NO_STORE } }
    );
  }

  try {
    const result = await aiCompletionService.generateText({
      task: "content_creation",
      requestedProviderModel: process.env.PROMPT_ENHANCER_MODEL?.trim() || null,
      system: NEXT_SUGGESTION_SYSTEM_PROMPT,
      prompt: buildNextSuggestionPrompt(turns),
      temperature: 0.5,
      maxOutputTokens: NEXT_SUGGESTION_MAX_OUTPUT_TOKENS,
      disableProviderReasoning: true,
      timeoutMs: NEXT_SUGGESTION_TIMEOUT_MS,
      userId: user.uid,
    });
    if (result.aiUnavailable) return NextResponse.json({ suggestion: null }, { headers: NO_STORE });
    return NextResponse.json({ suggestion: parseNextSuggestion(result.text) }, { headers: NO_STORE });
  } catch (err) {
    log.warn("Next-message suggestion failed", { error: err instanceof Error ? err.message : "unknown" });
    return NextResponse.json({ suggestion: null }, { headers: NO_STORE });
  }
}
