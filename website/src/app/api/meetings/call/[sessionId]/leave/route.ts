import { NextRequest, NextResponse } from "next/server";

import { chatRateLimitHeaders, checkChatRateLimit } from "@/lib/chat/rate-limit";
import { requireAuth } from "@/lib/firebase/middleware";
import { summarizeCallSession } from "@/lib/meetings/call-presence/brain";
import { resolveMeetingBotProvider } from "@/lib/meetings/call-presence/provider";
import {
  finalizeCallSession,
  getOwnedCallSession,
  updateCallSession,
} from "@/lib/meetings/call-presence/store";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";
export const maxDuration = 60;

const log = createServerLogger("MeetingsCallLeaveApi");
const PRIVATE = { "Cache-Control": "private, no-store" };

/**
 * Ends a Maria (Rearvy) call session: instructs any active call bot to leave
 * immediately, summarizes the transcript, and finalizes the session.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ sessionId: string }> }
) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const rate = await checkChatRateLimit(`meetings-call-leave:${auth.user.uid}`);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again shortly." },
      { status: 429, headers: { ...PRIVATE, ...chatRateLimitHeaders(rate) } }
    );
  }

  const { sessionId } = await context.params;
  let session = await getOwnedCallSession(auth.user.uid, sessionId);
  if (!session) {
    return NextResponse.json({ error: "Call session not found." }, { status: 404, headers: PRIVATE });
  }

  await updateCallSession(session.id, { status: "leaving" });

  if (session.providerBotId && session.provider !== "background_only") {
    const provider = resolveMeetingBotProvider(session.provider);
    if (provider) {
      await provider.leaveCall(session.providerBotId).catch((error) => {
        log.warn("Remote leaveCall error (continuing finalization):", error);
      });
    }
  }

  let summary = session.summary;
  if (!summary && session.publicTurns.length > 0) {
    try {
      summary = await summarizeCallSession({ userId: auth.user.uid, session });
    } catch (error) {
      log.warn("Could not summarize call session on leave:", error);
    }
  }

  session = (await finalizeCallSession(session.id, summary)) ?? {
    ...session,
    status: "ended",
    endedAt: new Date().toISOString(),
    summary,
  };

  return NextResponse.json({ session }, { headers: PRIVATE });
}
