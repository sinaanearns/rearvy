import { NextResponse, type NextRequest } from "next/server";

import { chatRateLimitHeaders, checkChatRateLimit } from "@/lib/chat/rate-limit";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";

const log = createServerLogger("MeetingStreamTokenRoute");
const TOKEN_URL = "https://streaming.assemblyai.com/v3/token";
const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Mints a short-lived AssemblyAI streaming token for the recorder. The
 * permanent API key stays on the server; the token is valid for two minutes to
 * open a session, and a session can last at most three hours.
 */
export async function POST(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  const apiKey = process.env.ASSEMBLYAI_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json(
      { error: "Meeting transcription is not configured." },
      { status: 503, headers: NO_STORE }
    );
  }

  const rate = await checkChatRateLimit(`meeting-token:${user!.uid}`);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many sessions. Please try again shortly." },
      { status: 429, headers: { ...chatRateLimitHeaders(rate), ...NO_STORE } }
    );
  }

  const url = new URL(TOKEN_URL);
  url.searchParams.set("expires_in_seconds", "120");
  url.searchParams.set("max_session_duration_seconds", "10800");

  try {
    // The raw key, no "Bearer" prefix, as AssemblyAI's streaming docs require.
    const response = await fetch(url, {
      headers: { Authorization: apiKey },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      log.warn("AssemblyAI streaming token request failed", { status: response.status });
      return NextResponse.json(
        { error: "Meeting transcription is unavailable right now." },
        { status: 502, headers: NO_STORE }
      );
    }
    const payload: unknown = await response.json();
    if (!payload || typeof payload !== "object" || !("token" in payload) || typeof payload.token !== "string") {
      throw new Error("AssemblyAI returned an invalid streaming token response");
    }
    return NextResponse.json({ token: payload.token }, { headers: NO_STORE });
  } catch (requestError) {
    log.warn("AssemblyAI streaming token request failed", requestError);
    return NextResponse.json(
      { error: "Could not start meeting transcription." },
      { status: 502, headers: NO_STORE }
    );
  }
}
