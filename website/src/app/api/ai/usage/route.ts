import { NextResponse, type NextRequest } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { readDailyAiUsage } from "@/lib/chat/free-cloud-allowance";
import { createServerLogger } from "@/lib/server-logger";
import { isFirestoreQuotaError } from "@/lib/assistant-alerts-resilience";
import { isFreeCloudAIEnabled } from "@/lib/ai/free-cloud";

export const runtime = "nodejs";
const log = createServerLogger("DailyAiUsageApi");
const headers = { "Cache-Control": "private, no-store", Vary: "Authorization" };
// Back off only the display lookup. Actual spending checks remain independent.
let retryAt = 0;
function unavailable() {
  const response = NextResponse.json({ error: "Your daily AI usage is temporarily unavailable." }, { status: 503, headers });
  const delay = Math.ceil((retryAt - Date.now()) / 1000);
  if (delay > 0) response.headers.set("Retry-After", String(delay));
  return response;
}

/** Available even after the daily allowance is exhausted; the caller cannot select another owner. */
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) {
    auth.error.headers.set("Cache-Control", headers["Cache-Control"]);
    return auth.error;
  }
  if (Date.now() < retryAt && isFreeCloudAIEnabled()) return unavailable();
  try {
    return NextResponse.json(await readDailyAiUsage(auth.user.uid, adminDb), { headers });
  } catch (error) {
    log.error("Could not read daily AI allowance", error);
    if (isFirestoreQuotaError(error)) retryAt = Date.now() + 300_000;
    return unavailable();
  }
}
