import { NextResponse, type NextRequest } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { readDailyAiUsage } from "@/lib/chat/free-cloud-allowance";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";
const log = createServerLogger("DailyAiUsageApi");
const headers = { "Cache-Control": "private, no-store", Vary: "Authorization" };

/** Available even after the daily allowance is exhausted; the caller cannot select another owner. */
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) {
    auth.error.headers.set("Cache-Control", headers["Cache-Control"]);
    return auth.error;
  }
  try {
    return NextResponse.json(await readDailyAiUsage(auth.user.uid, adminDb), { headers });
  } catch (error) {
    log.error("Could not read daily AI allowance", error);
    return NextResponse.json({ error: "Your daily AI usage is temporarily unavailable." }, { status: 503, headers });
  }
}
