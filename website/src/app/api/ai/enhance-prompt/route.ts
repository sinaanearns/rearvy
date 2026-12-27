import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { aiCompletionService, sanitizeModelRouteForClient } from "@/lib/ai/model-router";
import {
  MAX_PROMPT_ENHANCEMENT_INPUT_CHARS,
  PROMPT_ENHANCEMENT_ATTEMPT_TIMEOUT_MS,
  PROMPT_ENHANCEMENT_MAX_OUTPUT_TOKENS,
  PROMPT_ENHANCEMENT_SYSTEM_PROMPT,
  buildPromptEnhancementPrompt,
  normalizePromptEnhancementInput,
  parseEnhancedPrompt,
} from "@/lib/ai/prompt-enhancement";
import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { checkChatRateLimit, chatRateLimitHeaders } from "@/lib/chat/rate-limit";
import { createServerLogger } from "@/lib/server-logger";
import { createPromptEnhancementStreamResponse } from "@/lib/ai/prompt-enhancement-stream";

export const runtime = "nodejs";

const log = createServerLogger("EnhancePromptApi");
const NO_STORE = { "Cache-Control": "no-store" };

/** Improves a composer draft or a dictation transcript without executing it. */
export async function POST(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  let text: string;
  let streaming = false;
  try {
    const body = await readJsonRecord(request);
    text = normalizePromptEnhancementInput(body.text);
    if (body.stream !== undefined && typeof body.stream !== "boolean") {
      return NextResponse.json({ error: "stream must be a boolean." }, { status: 400, headers: NO_STORE });
    }
    streaming = body.stream === true;
  } catch (err) {
    if (isRequestBodyError(err)) {
      return NextResponse.json({ error: err.message }, { status: 400, headers: NO_STORE });
    }
    throw err;
  }

  if (!text) {
    return NextResponse.json({ error: "Text to enhance is required." }, { status: 400, headers: NO_STORE });
  }
  if (text.length > MAX_PROMPT_ENHANCEMENT_INPUT_CHARS) {
    return NextResponse.json(
      { error: `Text to enhance must be ${MAX_PROMPT_ENHANCEMENT_INPUT_CHARS} characters or fewer.` },
      { status: 413, headers: NO_STORE }
    );
  }

  const rateLimit = await checkChatRateLimit(user.uid);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again shortly." },
      { status: 429, headers: { ...chatRateLimitHeaders(rateLimit), ...NO_STORE } }
    );
  }

  if (streaming) {
    return createPromptEnhancementStreamResponse({
      signal: request.signal,
      generate: async (abortSignal) => {
        const { result } = await aiCompletionService.streamText({
          task: "content_creation",
          routingMode: "fast",
          requestedProviderModel: process.env.PROMPT_ENHANCER_MODEL?.trim() || null,
          system: PROMPT_ENHANCEMENT_SYSTEM_PROMPT,
          prompt: buildPromptEnhancementPrompt(text),
          temperature: 0.2,
          maxOutputTokens: PROMPT_ENHANCEMENT_MAX_OUTPUT_TOKENS,
          disableProviderReasoning: true,
          abortSignal,
          userId: user.uid,
        });
        return result.fullStream;
      },
      onError: (err) => log.warn("Streaming prompt enhancement failed", {
        error: err instanceof Error ? err.message : "Stream error",
      }),
    });
  }

  try {
    const result = await aiCompletionService.generateText({
      task: "content_creation",
      requestedProviderModel: process.env.PROMPT_ENHANCER_MODEL?.trim() || null,
      system: PROMPT_ENHANCEMENT_SYSTEM_PROMPT,
      prompt: buildPromptEnhancementPrompt(text),
      temperature: 0.2,
      maxOutputTokens: PROMPT_ENHANCEMENT_MAX_OUTPUT_TOKENS,
      // The user is waiting to paste: skip model thinking, and move on from a
      // stalled provider quickly enough to try the next one.
      disableProviderReasoning: true,
      timeoutMs: PROMPT_ENHANCEMENT_ATTEMPT_TIMEOUT_MS,
      userId: user.uid,
    });

    if (result.aiUnavailable) {
      return NextResponse.json(
        {
          text,
          enhanced: false,
          aiUnavailable: true,
          modelRoute: sanitizeModelRouteForClient(result.modelRoute),
        },
        { headers: NO_STORE }
      );
    }

    const enhanced = parseEnhancedPrompt(result.text);
    if (!enhanced) {
      log.warn("Prompt enhancement returned no usable text", {
        responseLength: result.text.length,
        finishReason: result.finishReason,
        modelRoute: sanitizeModelRouteForClient(result.modelRoute),
      });
      return NextResponse.json(
        { error: "Prompt enhancement returned no text." },
        { status: 502, headers: NO_STORE }
      );
    }

    return NextResponse.json({ text: enhanced, enhanced: true }, { headers: NO_STORE });
  } catch (err) {
    log.error("Prompt enhancement failed", err);
    return NextResponse.json(
      { error: "Prompt enhancement is unavailable right now." },
      { status: 502, headers: NO_STORE }
    );
  }
}
