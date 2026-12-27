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
import { CoworkerValidationError } from "@/lib/work/coworkers/coworker-model";
import { startCoworkerWork } from "@/lib/work/coworkers/coworker-work";
import { WorkMissionValidationError } from "@/lib/work/missions";
import { getWorkSchedulerSecret } from "@/lib/work/scheduler-auth";

export const runtime = "nodejs";

const log = createServerLogger("WorkCoworkerStartApi");
const PRIVATE = { "Cache-Control": "private, no-store" };

type Context = { params: Promise<{ id: string }> };

/** Hands the worker a task and starts it. */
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
    const result = await startCoworkerWork(adminDb, auth.user.uid, id, body);

    // Wake the scheduler now so the first cycle does not wait for the next
    // tick. Best effort: an open workspace and the cron both repair a miss.
    const secret = getWorkSchedulerSecret();
    if (result.started && secret && isContinuousChainEnabled()) {
      const origin = request.nextUrl.origin;
      after(() => fireSchedulerLink({ origin, secret, idleDepth: 0 }));
    }

    return NextResponse.json(
      { mission: result.mission, started: result.started },
      { status: 201, headers: PRIVATE }
    );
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
    log.error("Failed to start work:", error);
    return NextResponse.json(
      { error: "Could not start the work. Nothing was started." },
      { status: 500, headers: PRIVATE }
    );
  }
}
