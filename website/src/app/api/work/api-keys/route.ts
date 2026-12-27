import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { chatRateLimitHeaders, checkChatRateLimit } from "@/lib/chat/rate-limit";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import { ApiKeyVaultError, listApiKeyHandles, saveApiKey } from "@/lib/work/api-keys/api-key-vault";

export const runtime = "nodejs";

const log = createServerLogger("WorkApiKeysApi");
const PRIVATE = { "Cache-Control": "private, no-store" };

/** The API keys you have saved for Rearvy to use. Never the key itself. */
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    return NextResponse.json({ keys: await listApiKeyHandles(adminDb, auth.user.uid) }, { headers: PRIVATE });
  } catch (error) {
    log.error("Failed to list API keys:", error);
    return NextResponse.json({ error: "Could not load your API keys." }, { status: 500, headers: PRIVATE });
  }
}

/** Saves (or replaces, by name) an API key. It is encrypted on arrival and never returned. */
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const rate = await checkChatRateLimit(`api-keys:${auth.user.uid}`);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again shortly." },
      { status: 429, headers: { ...PRIVATE, ...chatRateLimitHeaders(rate) } }
    );
  }

  try {
    const body = await readJsonRecord(request);
    const key = await saveApiKey(adminDb, auth.user.uid, {
      name: body.name,
      domain: body.domain,
      key: body.key,
      placement: body.placement,
    });
    return NextResponse.json({ key }, { status: 201, headers: PRIVATE });
  } catch (error) {
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error.message }, { status: 400, headers: PRIVATE });
    }
    if (error instanceof ApiKeyVaultError) {
      return NextResponse.json({ error: error.message }, { status: error.status, headers: PRIVATE });
    }
    log.error("Failed to save API key:", error);
    return NextResponse.json({ error: "Could not save that API key." }, { status: 500, headers: PRIVATE });
  }
}
