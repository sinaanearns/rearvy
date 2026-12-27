import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { chatRateLimitHeaders, checkChatRateLimit } from "@/lib/chat/rate-limit";
import { requireAuth } from "@/lib/firebase/middleware";
import { resolveMeetingBotProvider } from "@/lib/meetings/call-presence/provider";
import {
  appendSpokenUtterance,
  getOwnedCallSession,
} from "@/lib/meetings/call-presence/store";
import type { SpokenCallUtterance } from "@/lib/meetings/call-presence/types";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";
export const maxDuration = 20;

const log = createServerLogger("MeetingsCallChatApi");
const PRIVATE = { "Cache-Control": "private, no-store" };

/**
 * Posts a public message into the meeting's chat window as Maria (Rearvy).
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ sessionId: string }> }
) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const rate = await checkChatRateLimit(`meetings-call-chat:${auth.user.uid}`);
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
    const message = typeof body.message === "string" ? body.message.trim().slice(0, 1500) : "";
    if (!message) {
      return NextResponse.json({ error: "Message cannot be empty." }, { status: 400, headers: PRIVATE });
    }

    if (!session.providerBotId || session.provider === "background_only") {
      return NextResponse.json(
        {
          error:
            "Maria (Rearvy) is currently running in Silent Background mode and is not visibly in the call chat. Switch to On Call or Both to send call chat messages.",
        },
        { status: 409, headers: PRIVATE }
      );
    }

    const provider = resolveMeetingBotProvider(session.provider);
    if (!provider) {
      return NextResponse.json(
        { error: "Call bot provider is unavailable." },
        { status: 503, headers: PRIVATE }
      );
    }

    await provider.sendChatMessage(session.providerBotId, message);

    const utterance: SpokenCallUtterance = {
      id: randomUUID().replace(/-/g, ""),
      text: message,
      trigger: "manual",
      deliveredVia: "chat",
      createdAt: new Date().toISOString(),
    };
    session = await appendSpokenUtterance(session, utterance);

    return NextResponse.json({ session, utterance }, { headers: PRIVATE });
  } catch (error) {
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error.message }, { status: 400, headers: PRIVATE });
    }
    log.error("Failed to send meeting chat message:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not send chat message." },
      { status: 500, headers: PRIVATE }
    );
  }
}
