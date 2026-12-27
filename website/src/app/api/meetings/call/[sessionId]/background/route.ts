import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { chatRateLimitHeaders, checkChatRateLimit } from "@/lib/chat/rate-limit";
import { requireAuth } from "@/lib/firebase/middleware";
import {
  generatePrivateCopilotCardsForCall,
  runOwnerPrivateBackgroundAction,
} from "@/lib/meetings/call-presence/brain";
import {
  appendBackgroundAction,
  appendCallTurn,
  appendPrivateCopilotCards,
  getOwnedCallSession,
} from "@/lib/meetings/call-presence/store";
import { runsPrivateBackground } from "@/lib/meetings/call-presence/types";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";
export const maxDuration = 30;

const log = createServerLogger("MeetingsCallBackgroundApi");
const PRIVATE = { "Cache-Control": "private, no-store" };

/**
 * Owner-private background lane for Maria (Rearvy).
 * Supports:
 * - action="ask": Run a private background query/research with K=5 memories
 * - action="ingest_turn": Ingest a local transcript turn (anonymous background / hybrid)
 * - action="refresh_copilot": Generate fresh silent copilot cards from the latest turns
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ sessionId: string }> }
) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const rate = await checkChatRateLimit(`meetings-call-bg:${auth.user.uid}`);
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

  try {
    const body = await readJsonRecord(request);
    const action = typeof body.action === "string" ? body.action.trim().toLowerCase() : "ask";

    if (action === "ingest_turn") {
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (!text) {
        return NextResponse.json({ error: "Turn text is required." }, { status: 400, headers: PRIVATE });
      }
      const speaker =
        typeof body.speaker === "string" && body.speaker.trim()
          ? body.speaker.trim().slice(0, 60)
          : "Speaker";
      const elapsedFallback = Math.max(0, Date.now() - new Date(session.startedAt).getTime());
      const startMs =
        typeof body.startMs === "number" && Number.isFinite(body.startMs)
          ? Math.max(0, Math.floor(body.startMs))
          : elapsedFallback;

      session = await appendCallTurn(session, { speaker, text, startMs });

      let newCardsCount = 0;
      if (runsPrivateBackground(session.presenceMode) && body.triggerCopilot !== false) {
        const cards = await generatePrivateCopilotCardsForCall({
          userId: auth.user.uid,
          session,
        });
        if (cards.length > 0) {
          session = await appendPrivateCopilotCards(session, cards);
          newCardsCount = cards.length;
        }
      }

      return NextResponse.json({ session, newCardsCount }, { headers: PRIVATE });
    }

    if (action === "refresh_copilot") {
      const cards = await generatePrivateCopilotCardsForCall({
        userId: auth.user.uid,
        session,
      });
      if (cards.length > 0) {
        session = await appendPrivateCopilotCards(session, cards);
      }
      return NextResponse.json({ session, cards }, { headers: PRIVATE });
    }

    // Default: action === "ask"
    const instruction =
      typeof body.instruction === "string"
        ? body.instruction.trim()
        : typeof body.question === "string"
          ? body.question.trim()
          : "";

    if (!instruction) {
      return NextResponse.json(
        { error: "Provide an instruction or question for Maria's private background lane." },
        { status: 400, headers: PRIVATE }
      );
    }

    const actionResult = await runOwnerPrivateBackgroundAction({
      userId: auth.user.uid,
      session,
      instruction,
    });
    session = await appendBackgroundAction(session, actionResult);

    return NextResponse.json({ session, actionResult }, { headers: PRIVATE });
  } catch (error) {
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error.message }, { status: 400, headers: PRIVATE });
    }
    log.error("Private background action failed:", error);
    return NextResponse.json(
      { error: "Maria could not complete that private background action." },
      { status: 500, headers: PRIVATE }
    );
  }
}
