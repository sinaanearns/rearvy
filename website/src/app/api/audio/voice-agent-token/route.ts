import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { checkChatRateLimit, chatRateLimitHeaders } from "@/lib/chat/rate-limit";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";

const log = createServerLogger("VoiceAgentTokenRoute");
const TOKEN_URL = "https://agents.assemblyai.com/v1/token";

export async function POST(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  const apiKey = process.env.ASSEMBLYAI_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json(
      { error: "AssemblyAI Voice Agent is not configured." },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  const rateLimit = await checkChatRateLimit(user!.uid);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: "Too many voice sessions. Please try again shortly." },
      { status: 429, headers: { ...chatRateLimitHeaders(rateLimit), "Cache-Control": "no-store" } }
    );
  }

  const url = new URL(TOKEN_URL);
  url.searchParams.set("expires_in_seconds", "60");
  url.searchParams.set("max_session_duration_seconds", "600");

  try {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${apiKey}` },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      log.warn("AssemblyAI Voice Agent token request failed", { status: response.status });
      return NextResponse.json(
        { error: "AssemblyAI Voice Agent is unavailable for this account." },
        { status: 502, headers: { "Cache-Control": "no-store" } }
      );
    }

    const payload: unknown = await response.json();
    if (!payload || typeof payload !== "object" || !("token" in payload) || typeof payload.token !== "string") {
      throw new Error("AssemblyAI returned an invalid voice token response");
    }

    return NextResponse.json(
      { token: payload.token },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (requestError) {
    log.warn("AssemblyAI Voice Agent token request failed", requestError);
    return NextResponse.json(
      { error: "Could not start AssemblyAI voice chat." },
      { status: 502, headers: { "Cache-Control": "no-store" } }
    );
  }
}
