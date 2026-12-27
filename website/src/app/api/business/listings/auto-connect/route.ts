import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import {
  candidateSpecUrls,
  draftFromSpec,
  fallbackDraft,
  parseApiSpec,
} from "@/lib/business-listings/auto-connect";
import { fetchPublicText } from "@/lib/channels/http";
import { chatRateLimitHeaders, checkChatRateLimit } from "@/lib/chat/rate-limit";
import { requireAuth } from "@/lib/firebase/middleware";

export const runtime = "nodejs";

const PRIVATE = { "Cache-Control": "private, no-store" };

function httpUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!/^https?:\/\/\S+\.\S+/i.test(trimmed)) return null;
  return trimmed;
}

/**
 * Finds a website's published API description and returns a ready Quick
 * Connect draft. Only public addresses are read (DNS-guarded, every redirect
 * re-checked) and no API key is accepted or sent: discovery is anonymous, and
 * the key stays in the owner's form until they save.
 */
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const rate = await checkChatRateLimit(`listing-auto-connect:${auth.user.uid}`);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again shortly." },
      { status: 429, headers: { ...PRIVATE, ...chatRateLimitHeaders(rate) } }
    );
  }

  let websiteUrl: string | null;
  let apiUrl: string | null;
  let name: string;
  try {
    const body = await readJsonRecord(request);
    websiteUrl = httpUrl(body.url);
    apiUrl = httpUrl(body.apiUrl);
    name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : "";
  } catch (error) {
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error.message }, { status: 400, headers: PRIVATE });
    }
    throw error;
  }
  if (!websiteUrl && !apiUrl) {
    return NextResponse.json({ error: "Enter your website address first." }, { status: 400, headers: PRIVATE });
  }

  const candidates = candidateSpecUrls(websiteUrl ?? apiUrl!, apiUrl);
  const startedAt = Date.now();
  for (const candidate of candidates) {
    if (Date.now() - startedAt > 20_000) break;
    try {
      const page = await fetchPublicText(candidate, {
        maxBytes: 3_000_000,
        timeoutMs: 5_000,
        accept: "application/json",
      });
      if (page.status < 200 || page.status >= 300) continue;
      const spec = parseApiSpec(page.text, page.url);
      if (spec) {
        return NextResponse.json({ draft: draftFromSpec(spec, page.url, name) }, { headers: PRIVATE });
      }
    } catch {
      // Unreachable, blocked or not JSON: try the next likely address.
    }
  }

  const endpointUrl = apiUrl ?? new URL(websiteUrl!).origin;
  return NextResponse.json(
    { draft: fallbackDraft({ name, summary: null, endpointUrl }) },
    { headers: PRIVATE }
  );
}
