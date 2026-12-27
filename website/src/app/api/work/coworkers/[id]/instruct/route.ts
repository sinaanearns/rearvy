import { after, NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { chatRateLimitHeaders, checkChatRateLimit } from "@/lib/chat/rate-limit";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import { AgentConversationError } from "@/lib/work/agent/agent-conversation";
import { agentLimitResponse } from "@/lib/work/agent/agent-http";
import {
  fireSchedulerLink,
  isContinuousChainEnabled,
} from "@/lib/work/continuous/continuous-chain";
import { instructCoworker } from "@/lib/work/coworkers/coworker-instruct";
import { CoworkerValidationError } from "@/lib/work/coworkers/coworker-model";
import { WorkMissionValidationError } from "@/lib/work/missions";
import { getWorkSchedulerSecret } from "@/lib/work/scheduler-auth";

export const runtime = "nodejs";

const log = createServerLogger("WorkCoworkerInstructApi");
const PRIVATE = { "Cache-Control": "private, no-store" };

type Context = { params: Promise<{ id: string }> };

/**
 * The single message box. Adds a job, removes one, or reports that the message
 * is a question (the client then sends it to the conversation, so an answer
 * never changes the worker's jobs).
 */
export async function POST(request: NextRequest, { params }: Context) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const rate = await checkChatRateLimit(`agent:${auth.user.uid}`);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again shortly." },
      { status: 429, headers: { ...PRIVATE, ...chatRateLimitHeaders(rate) } }
    );
  }

  try {
    const [{ id }, body] = await Promise.all([params, readJsonRecord(request)]);
    const result = await instructCoworker(adminDb, auth.user.uid, id, {
      ...body,
      text: body.text ?? body.instruction,
    });

    const secret = getWorkSchedulerSecret();
    if (result.action === "added" && result.started && secret && isContinuousChainEnabled()) {
      const origin = request.nextUrl.origin;
      after(() => fireSchedulerLink({ origin, secret, idleDepth: 0 }));
    }

    return NextResponse.json(result, {
      status: result.action === "added" ? 201 : 200,
      headers: PRIVATE,
    });
  } catch (error) {
    const limited = agentLimitResponse(error);
    if (limited) return limited;
    if (
      error instanceof CoworkerValidationError ||
      error instanceof AgentConversationError ||
      error instanceof WorkMissionValidationError ||
      isRequestBodyError(error)
    ) {
      const status =
        error instanceof CoworkerValidationError || error instanceof AgentConversationError
          ? error.status
          : error instanceof WorkMissionValidationError
            ? 422
            : 400;
      return NextResponse.json({ error: error.message }, { status, headers: PRIVATE });
    }
    log.error("Failed to handle the instruction:", error);
    return NextResponse.json(
      { error: "Could not handle that message. Nothing was changed." },
      { status: 500, headers: PRIVATE }
    );
  }
}
