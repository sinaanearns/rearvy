import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { aiCompletionService } from "@/lib/ai/model-router";
import { resolveChatProviderModel } from "@/lib/ai/models";
import { sanitizeAssistantText } from "@/lib/ai/sanitize";
import {
  normalizeProviderTokenUsage,
  selectBillableTokenUsage,
} from "@/lib/ai/token-usage";
import { createServerLogger } from "@/lib/server-logger";
import { requireRearvyApiKey } from "@/lib/developer/api-auth";
import {
  apiCreditBalanceHeaders,
  insufficientApiCreditsResponse,
  releaseReservedApiCredits,
  reserveTextApiCredits,
  settleTextApiCredits,
} from "@/lib/developer/api-credit-guard";
import type { ApiCreditReservation } from "@/lib/developer/api-credit-store";
import { buildApiSystemPrompt } from "@/lib/developer/api-system-prompt";
import {
  publicApiErrorResponse,
  publicApiJson,
  readPublicApiJson,
} from "@/lib/developer/public-api-response";
import {
  createResponsesEventStream,
  createResponsesOutput,
  createResponsesToolSet,
  normalizeResponsesToolCalls,
  parseResponsesRequest,
  responsesCustomToolNames,
  responsesToolChoice,
  toResponsesModelInput,
  type ResponsesUsage,
} from "@/lib/developer/public-responses-api";
import { resolvePublicModel } from "@/lib/developer/public-models";
import { publicApiRequestHeaders } from "@/lib/developer/public-api-request-context";
import { REARVY_API_KEY_ISSUER } from "@/lib/developer/rearvy-api-key";

const log = createServerLogger("RearvyApiResponses");

function responseUsage(value: unknown): ResponsesUsage | undefined {
  const usage = normalizeProviderTokenUsage(value);
  if (!usage) return undefined;
  return {
    input_tokens: usage.inputTokens ?? 0,
    input_tokens_details: { cached_tokens: 0 },
    output_tokens: usage.outputTokens ?? 0,
    output_tokens_details: { reasoning_tokens: 0 },
    total_tokens: usage.totalTokens,
  };
}

function rateLimitHeaders(
  rateLimit: { limit: number; remaining: number; resetAt: number },
  requestId: string
) {
  return {
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "Content-Type": "text/event-stream; charset=utf-8",
    "X-Accel-Buffering": "no",
    "X-RateLimit-Limit": String(rateLimit.limit),
    "X-RateLimit-Remaining": String(rateLimit.remaining),
    "X-RateLimit-Reset": String(Math.ceil(rateLimit.resetAt / 1_000)),
    ...publicApiRequestHeaders(requestId),
  };
}

async function generateOrNull(request: Parameters<typeof aiCompletionService.generateText>[0]) {
  try {
    return await aiCompletionService.generateText(request);
  } catch (error) {
    log.warn("Rearvy Responses model attempt failed:", error);
    return null;
  }
}

/** OpenAI Responses-compatible endpoint for connected clients. */
export async function POST(request: NextRequest) {
  const auth = await requireRearvyApiKey(request, {
    requiredScope: "chat",
    rateLimitBucket: "inference",
  });
  if (auth.error) return auth.error;
  const { apiKey, rateLimit, requestId } = auth;
  let reservation: ApiCreditReservation | null = null;

  try {
    const body = await readPublicApiJson(request, 16 * 1024 * 1024);
    const parsed = parseResponsesRequest(body);
    const input = toResponsesModelInput(parsed);
    const tools = createResponsesToolSet(parsed);
    const customToolNames = responsesCustomToolNames(parsed);
    const toolChoice = responsesToolChoice(parsed, tools);
    const resolved = resolvePublicModel(parsed.model);
    const creditReservation = await reserveTextApiCredits({
      userId: apiKey.userId,
      apiKeyId: apiKey.id,
      endpoint: "/api/v1/responses",
      requestId,
      requestBody: body,
      maxOutputTokens: parsed.maxOutputTokens,
    });
    if (!creditReservation.ok) {
      return insufficientApiCreditsResponse({
        result: creditReservation,
        rateLimit,
        requestId,
      });
    }
    const activeReservation = creditReservation.reservation;
    reservation = activeReservation;
    const pinnedProviderModel =
      resolved.model.tier === "auto" ? null : resolveChatProviderModel(resolved.model.tier);
    const baseRequest = {
      system: buildApiSystemPrompt(input.callerSystem),
      messages: input.messages,
      task: resolved.model.task,
      maxOutputTokens: parsed.maxOutputTokens,
      temperature: parsed.temperature,
      enableProviderReasoning: Boolean(parsed.reasoningEffort && parsed.reasoningEffort !== "none"),
      userId: apiKey.userId,
      usageContext: {
        source: "public_api" as const,
        endpoint: "/api/v1/responses",
        requestId,
        apiKeyId: apiKey.id,
        anonymous: false,
      },
      tools,
      prepareStep: toolChoice ? () => ({ toolChoice }) : undefined,
    };

    let result = await generateOrNull({
      ...baseRequest,
      requestedProviderModel: pinnedProviderModel,
    });
    let degraded = false;
    let toolCalls = normalizeResponsesToolCalls(result?.toolCalls);
    if (
      pinnedProviderModel &&
      (!result || result.aiUnavailable || (!result.text && !toolCalls.length))
    ) {
      const fallback = await generateOrNull({ ...baseRequest, requestedProviderModel: null });
      const fallbackToolCalls = normalizeResponsesToolCalls(fallback?.toolCalls);
      if (fallback && !fallback.aiUnavailable && (fallback.text || fallbackToolCalls.length)) {
        result = fallback;
        toolCalls = fallbackToolCalls;
        degraded = true;
      }
    }

    if (!result || result.aiUnavailable || (!result.text && !toolCalls.length)) {
      await releaseReservedApiCredits({
        userId: apiKey.userId,
        reservation: activeReservation,
      });
      reservation = null;
      return publicApiJson(
        {
          error: {
            type: "service_unavailable",
            message: `${REARVY_API_KEY_ISSUER} could not serve this request right now. Try again shortly.`,
          },
        },
        { status: 503, rateLimit, requestId }
      );
    }

    const responseId = `resp_${randomUUID()}`;
    const createdAt = Math.floor(Date.now() / 1_000);
    const text = sanitizeAssistantText(result.text ?? "");
    const output = createResponsesOutput({ responseId, text, toolCalls, customToolNames });
    const billedUsage = selectBillableTokenUsage(result);
    const usage = responseUsage(billedUsage);
    const creditBalance = await settleTextApiCredits({
      userId: apiKey.userId,
      reservation: activeReservation,
      usage: billedUsage,
      providerModel: result.modelRoute?.providerModel,
    });
    reservation = null;
    const notice = [
      resolved.notice,
      degraded ? `${resolved.model.name} was unavailable; Rearvy used a fallback route.` : null,
    ]
      .filter(Boolean)
      .join(" ");
    const response = {
      id: responseId,
      object: "response",
      created_at: createdAt,
      status: "completed",
      model: resolved.model.id,
      output,
      parallel_tool_calls: parsed.parallelToolCalls,
      error: null,
      incomplete_details: null,
      previous_response_id: null,
      store: false,
      ...(notice ? { notice } : {}),
      ...(usage ? { usage } : {}),
    };

    if (parsed.stream) {
      return new Response(createResponsesEventStream(response), {
        headers: {
          ...rateLimitHeaders(rateLimit, requestId),
          ...apiCreditBalanceHeaders(creditBalance),
        },
      });
    }
    return publicApiJson(response, {
      rateLimit,
      requestId,
      headers: apiCreditBalanceHeaders(creditBalance),
    });
  } catch (error) {
    try {
      await releaseReservedApiCredits({
        userId: apiKey.userId,
        reservation,
      });
    } catch (releaseError) {
      log.error(`Failed to release API credits (${requestId}):`, releaseError);
    }
    return publicApiErrorResponse(error, "Failed to complete the Responses request.", {
      rateLimit,
      requestId,
      log: (cause) => log.error(`Rearvy Responses request failed (${requestId}):`, cause),
    });
  }
}
