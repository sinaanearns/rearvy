import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/firebase/admin";
import { aiCompletionService } from "@/lib/ai/model-router";
import { sanitizeAssistantText } from "@/lib/ai/sanitize";
import { checkPublicApiRateLimit } from "@/lib/developer/public-api-rate-limit";
import { createServerLogger } from "@/lib/server-logger";
import {
  GLIMS_AI_MAX_OUTPUT_TOKENS,
  GLIMS_AI_TIMEOUT_MS,
  GLIMS_REARVY_CAPTION_SYSTEM_PROMPT,
  GLIMS_REARVY_CHAT_SYSTEM_PROMPT,
  buildGlimsAiFallbackReply,
  buildGlimsAiPrompt,
  buildGlimsRearvyHandoffPrompt,
  getGlimsAiCorsHeaders,
  glimsAiRequestSchema,
  isAllowedGlimsAiOrigin,
  parseGlimsCaptionResponse,
} from "@/lib/glims/rearvy-ai-bridge";

export const runtime = "nodejs";

const log = createServerLogger("GlimsRearvyAiRoute");

function clientKeyFromRequest(request: NextRequest, uid?: string): string {
  if (uid) return `glims-ai:user:${uid}`;
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const realIp = request.headers.get("x-real-ip")?.trim();
  return `glims-ai:ip:${forwarded || realIp || "anonymous"}`;
}

export async function OPTIONS(request: NextRequest) {
  const origin = request.headers.get("origin") ?? "";
  const isDev = process.env.NODE_ENV !== "production";
  const headers = getGlimsAiCorsHeaders(
    origin,
    request.nextUrl.origin,
    process.env.GLIMS_LOGIN_ORIGINS,
    isDev
  );
  if (origin && !isAllowedGlimsAiOrigin(origin, request.nextUrl.origin, process.env.GLIMS_LOGIN_ORIGINS, isDev)) {
    return new NextResponse(null, { status: 403, headers });
  }
  return new NextResponse(null, { status: 204, headers });
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin") ?? "";
  const isDev = process.env.NODE_ENV !== "production";
  const headers = getGlimsAiCorsHeaders(
    origin,
    request.nextUrl.origin,
    process.env.GLIMS_LOGIN_ORIGINS,
    isDev
  );

  if (!isAllowedGlimsAiOrigin(origin, request.nextUrl.origin, process.env.GLIMS_LOGIN_ORIGINS, isDev)) {
    return NextResponse.json({ error: "Origin not permitted for Glims Rearvy AI." }, { status: 403, headers });
  }

  let verifiedUid: string | undefined;
  const bearer = request.headers.get("authorization")?.match(/^Bearer ([^\s]{1,8192})$/)?.[1];
  if (bearer) {
    try {
      const decoded = await adminAuth.verifyIdToken(bearer);
      verifiedUid = decoded.uid;
    } catch {
      // Optional auth: continue as guest Glims user without failing the chat reply.
    }
  }

  const rate = await checkPublicApiRateLimit(clientKeyFromRequest(request, verifiedUid), "write");
  if (!rate.success) {
    return NextResponse.json(
      { error: "Rearvy AI is receiving too many messages right now. Try again in a moment." },
      { status: 429, headers }
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400, headers });
  }

  const parsed = glimsAiRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid Glims AI request." },
      { status: 400, headers }
    );
  }

  const input = parsed.data;
  const handoffPrompt = buildGlimsRearvyHandoffPrompt(input);
  const prompt = buildGlimsAiPrompt(input);

  try {
    const result = await aiCompletionService.generateText({
      task: input.mode === "caption" ? "content_creation" : "chat_assistant",
      routingMode: "fast",
      system:
        input.mode === "caption"
          ? GLIMS_REARVY_CAPTION_SYSTEM_PROMPT
          : GLIMS_REARVY_CHAT_SYSTEM_PROMPT,
      prompt,
      temperature: input.mode === "caption" ? 0.6 : 0.45,
      maxOutputTokens: GLIMS_AI_MAX_OUTPUT_TOKENS,
      disableProviderReasoning: true,
      timeoutMs: GLIMS_AI_TIMEOUT_MS,
      userId: verifiedUid,
    });

    if (result.aiUnavailable || !result.text.trim()) {
      const fallback = buildGlimsAiFallbackReply(input);
      return NextResponse.json(
        {
          reply: fallback,
          handoffPrompt,
          aiUnavailable: true,
        },
        { headers }
      );
    }

    const cleanText = sanitizeAssistantText(result.text).trim();

    if (input.mode === "caption") {
      const captionResult = parseGlimsCaptionResponse(cleanText);
      if (captionResult) {
        return NextResponse.json(
          {
            reply: captionResult.caption,
            caption: captionResult.caption,
            tags: captionResult.tags,
            handoffPrompt,
          },
          { headers }
        );
      }
    }

    return NextResponse.json(
      {
        reply: cleanText || buildGlimsAiFallbackReply(input),
        handoffPrompt,
      },
      { headers }
    );
  } catch (error) {
    log.warn("Glims Rearvy AI generation fell back", {
      error: error instanceof Error ? error.message : "unknown",
    });
    return NextResponse.json(
      {
        reply: buildGlimsAiFallbackReply(input),
        handoffPrompt,
        aiUnavailable: true,
      },
      { headers }
    );
  }
}
