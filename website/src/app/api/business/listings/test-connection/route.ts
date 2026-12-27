import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { buildAuthHeaders, interpretProbeStatus } from "@/lib/business-listings/auto-connect";
import { chatRateLimitHeaders, checkChatRateLimit } from "@/lib/chat/rate-limit";
import { requireAuth } from "@/lib/firebase/middleware";
import { createSafeHttpGateway } from "@/lib/flows/http";

export const runtime = "nodejs";

const PRIVATE = { "Cache-Control": "private, no-store" };
const HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/;

/**
 * Sends one GET to the owner's endpoint with the key they typed, before they
 * save, and says whether the key looks accepted. Public HTTPS addresses only,
 * no redirects (a redirect could carry the key elsewhere), and the key is never
 * stored, logged or echoed back.
 */
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const rate = await checkChatRateLimit(`listing-test-connection:${auth.user.uid}`);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again shortly." },
      { status: 429, headers: { ...PRIVATE, ...chatRateLimitHeaders(rate) } }
    );
  }

  let endpointUrl = "";
  let authHeader = "Authorization";
  let authScheme: string | null = null;
  let apiKey = "";
  try {
    const body = await readJsonRecord(request);
    endpointUrl = typeof body.endpointUrl === "string" ? body.endpointUrl.trim() : "";
    authHeader = typeof body.authHeader === "string" && body.authHeader.trim() ? body.authHeader.trim() : "Authorization";
    authScheme = typeof body.authScheme === "string" ? body.authScheme : null;
    apiKey = typeof body.apiKey === "string" ? body.apiKey : "";
  } catch (error) {
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error.message }, { status: 400, headers: PRIVATE });
    }
    throw error;
  }

  let url: URL;
  try {
    url = new URL(endpointUrl);
  } catch {
    return NextResponse.json({ error: "Enter the endpoint address first." }, { status: 400, headers: PRIVATE });
  }
  if (url.protocol !== "https:" || url.username || url.password) {
    return NextResponse.json({ error: "The endpoint must be an https:// address." }, { status: 400, headers: PRIVATE });
  }
  if (!apiKey.trim()) {
    return NextResponse.json({ error: "Enter your API key first." }, { status: 400, headers: PRIVATE });
  }
  if (!HEADER_NAME.test(authHeader)) {
    return NextResponse.json({ error: "That auth header name is not valid." }, { status: 400, headers: PRIVATE });
  }

  try {
    const result = await createSafeHttpGateway().request({
      method: "GET",
      url: url.toString(),
      headers: buildAuthHeaders(authHeader, authScheme, apiKey.trim()),
      query: {},
      body: { kind: "none" },
      timeoutMs: 8_000,
      maxBytes: 64 * 1024,
      followRedirects: false,
      responseFormat: "auto",
      signal: AbortSignal.timeout(10_000),
    });
    return NextResponse.json({ status: result.status, ...interpretProbeStatus(result.status) }, { headers: PRIVATE });
  } catch {
    return NextResponse.json(
      { status: 0, verdict: "error", message: "Could not reach your app. Check the endpoint address." },
      { headers: PRIVATE }
    );
  }
}
