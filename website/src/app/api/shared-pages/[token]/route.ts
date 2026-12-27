import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { chatRateLimitHeaders, checkChatRateLimit } from "@/lib/chat/rate-limit";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { getUserFromRequest } from "@/lib/firebase/server";
import { createServerLogger } from "@/lib/server-logger";
import { SharedPageError } from "@/lib/shared-pages/shared-page-model";
import {
  deleteSharedPage,
  getSharedPageForViewer,
  setSharedPageVisibility,
} from "@/lib/shared-pages/shared-page-store";

export const runtime = "nodejs";

const log = createServerLogger("SharedPageApi");
// Never cached: switching a link off must take effect on the next request, and a page
// that is only for the owner must not be kept anywhere on the way.
const HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };

/**
 * Opens a page. The owner (signed in) can always open it; anyone else can only
 * while the owner's share link is on. Everything else is a plain "not found", so
 * a private page cannot be told apart from one that does not exist.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await params;
    const { data } = await getUserFromRequest(request);
    const found = await getSharedPageForViewer(adminDb, token, data.user?.uid ?? null);
    if (!found) return NextResponse.json({ error: "Page not found." }, { status: 404, headers: HEADERS });
    return NextResponse.json(
      {
        page: found.page.content,
        createdAt: found.page.created_at,
        isOwner: found.isOwner,
        shared: found.shared,
        sharedUntil: found.isOwner ? found.page.shared_until : null,
      },
      { headers: HEADERS }
    );
  } catch (error) {
    log.error("Failed to open shared page:", error);
    return NextResponse.json({ error: "Page not found." }, { status: 404, headers: HEADERS });
  }
}

/** `{ visibility: "link" | "private" }`: turn the 30-day share link on or off. Owner only. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  const rate = await checkChatRateLimit(`shared-pages:${auth.user.uid}`);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again shortly." },
      { status: 429, headers: { ...HEADERS, ...chatRateLimitHeaders(rate) } }
    );
  }
  try {
    const [{ token }, body] = await Promise.all([params, readJsonRecord(request)]);
    if (body.visibility !== "link" && body.visibility !== "private") {
      return NextResponse.json({ error: "Choose link or private." }, { status: 422, headers: HEADERS });
    }
    const result = await setSharedPageVisibility(adminDb, auth.user.uid, token, body.visibility);
    return NextResponse.json(result, { headers: HEADERS });
  } catch (error) {
    if (error instanceof SharedPageError) {
      return NextResponse.json({ error: error.message }, { status: error.status, headers: HEADERS });
    }
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error.message }, { status: 400, headers: HEADERS });
    }
    log.error("Failed to update shared page:", error);
    return NextResponse.json({ error: "Could not update that page." }, { status: 500, headers: HEADERS });
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const { token } = await params;
    await deleteSharedPage(adminDb, auth.user.uid, token);
    return NextResponse.json({ ok: true }, { headers: HEADERS });
  } catch (error) {
    if (error instanceof SharedPageError) {
      return NextResponse.json({ error: error.message }, { status: error.status, headers: HEADERS });
    }
    log.error("Failed to delete shared page:", error);
    return NextResponse.json({ error: "Could not delete that page." }, { status: 500, headers: HEADERS });
  }
}
