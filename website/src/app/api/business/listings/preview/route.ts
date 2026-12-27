import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { extractSitePreview } from "@/lib/business-listings/site-preview";
import { fetchPublicText } from "@/lib/channels/http";
import { chatRateLimitHeaders, checkChatRateLimit } from "@/lib/chat/rate-limit";
import { requireAuth } from "@/lib/firebase/middleware";

export const runtime = "nodejs";

const PRIVATE = { "Cache-Control": "private, no-store" };

/**
 * Reads a public website's name and description so a new listing fills itself
 * in from just its URL. Public addresses only (DNS-guarded, every redirect
 * re-checked), small and quick; a site that cannot be read just returns
 * nothing to prefill.
 */
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const rate = await checkChatRateLimit(`listing-preview:${auth.user.uid}`);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again shortly." },
      { status: 429, headers: { ...PRIVATE, ...chatRateLimitHeaders(rate) } }
    );
  }

  let url: string;
  try {
    const body = await readJsonRecord(request);
    url = typeof body.url === "string" ? body.url.trim() : "";
  } catch (error) {
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error.message }, { status: 400, headers: PRIVATE });
    }
    throw error;
  }
  if (!/^https?:\/\//i.test(url)) {
    return NextResponse.json({ error: "Enter a website address." }, { status: 400, headers: PRIVATE });
  }

  try {
    const page = await fetchPublicText(url, {
      maxBytes: 1_000_000,
      timeoutMs: 8_000,
      accept: "text/html,application/xhtml+xml",
    });
    if (page.status < 200 || page.status >= 300 || !/html/i.test(page.contentType)) {
      return NextResponse.json({ name: null, description: null }, { headers: PRIVATE });
    }
    return NextResponse.json(extractSitePreview(page.text), { headers: PRIVATE });
  } catch {
    // Unreachable, blocked or private: the owner types the details instead.
    return NextResponse.json({ name: null, description: null }, { headers: PRIVATE });
  }
}
