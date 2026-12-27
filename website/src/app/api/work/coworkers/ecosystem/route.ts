import { NextRequest, NextResponse } from "next/server";
import { readJsonRecord } from "@/lib/api/request-body";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { chatRateLimitHeaders, checkChatRateLimit } from "@/lib/chat/rate-limit";
import { COWORKER_PRIVATE_HEADERS, coworkerApiError } from "@/lib/work/coworkers/coworker-api";
import { executeCoworkerCommand } from "@/lib/work/coworkers/coworker-commands";
import { getCoworkerEcosystem } from "@/lib/work/coworkers/coworker-ecosystem-store";

export const runtime = "nodejs";
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request); if (auth.error) return auth.error;
  try { return NextResponse.json(await getCoworkerEcosystem(adminDb, auth.user.uid), { headers: COWORKER_PRIVATE_HEADERS }); }
  catch (error) { return coworkerApiError(error, "Could not load your teams and lessons."); }
}
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request); if (auth.error) return auth.error;
  const rate = await checkChatRateLimit(`agent:${auth.user.uid}`);
  if (!rate.allowed) return NextResponse.json({ error: "Too many requests. Please try again shortly." }, { status: 429, headers: { ...COWORKER_PRIVATE_HEADERS, ...chatRateLimitHeaders(rate) } });
  try { return NextResponse.json(await executeCoworkerCommand(adminDb, auth.user.uid, await readJsonRecord(request)), { headers: COWORKER_PRIVATE_HEADERS }); }
  catch (error) { return coworkerApiError(error, "Could not update your team."); }
}
