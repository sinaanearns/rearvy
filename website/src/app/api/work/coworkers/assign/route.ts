import { after, NextRequest, NextResponse } from "next/server";
import { readJsonRecord } from "@/lib/api/request-body";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { chatRateLimitHeaders, checkChatRateLimit } from "@/lib/chat/rate-limit";
import { fireSchedulerLink, isContinuousChainEnabled } from "@/lib/work/continuous/continuous-chain";
import { getWorkSchedulerSecret } from "@/lib/work/scheduler-auth";
import { COWORKER_PRIVATE_HEADERS, coworkerApiError } from "@/lib/work/coworkers/coworker-api";
import { assignCoworkerWork } from "@/lib/work/coworkers/coworker-assignment";

export const runtime = "nodejs";
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request); if (auth.error) return auth.error;
  const rate = await checkChatRateLimit(`agent:${auth.user.uid}`);
  if (!rate.allowed) return NextResponse.json({ error: "Too many requests. Please try again shortly." }, { status: 429, headers: { ...COWORKER_PRIVATE_HEADERS, ...chatRateLimitHeaders(rate) } });
  try {
    const result = await assignCoworkerWork(adminDb, auth.user.uid, await readJsonRecord(request));
    const secret = getWorkSchedulerSecret();
    if (result.created && result.assignment.mode === "continuous" && secret && isContinuousChainEnabled()) after(() => fireSchedulerLink({ origin: request.nextUrl.origin, secret, idleDepth: 0 }));
    return NextResponse.json(result, { status: result.created ? 201 : 200, headers: COWORKER_PRIVATE_HEADERS });
  } catch (error) { return coworkerApiError(error, "Could not assign this work."); }
}
