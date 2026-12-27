import { after, NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import { fireSchedulerLink, isContinuousChainEnabled } from "@/lib/work/continuous/continuous-chain";
import { answerAndNotify } from "@/lib/work/owner-questions/owner-question-service";
import { OwnerQuestionError } from "@/lib/work/owner-questions/owner-question-store";
import { getWorkSchedulerSecret } from "@/lib/work/scheduler-auth";

export const runtime = "nodejs";

const log = createServerLogger("WorkOwnerQuestionApi");
const PRIVATE = { "Cache-Control": "private, no-store" };

type Context = { params: Promise<{ id: string }> };

/** Answer a question: `{ optionId }`, or `{ dismiss: true }`. */
export async function POST(request: NextRequest, { params }: Context) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const [{ id }, body] = await Promise.all([params, readJsonRecord(request)]);
    const result = await answerAndNotify(adminDb, auth.user.uid, id, {
      optionId: body.optionId,
      dismiss: body.dismiss === true,
    });
    // The worker is already running; wake the scheduler so it sees the answer at once.
    const secret = getWorkSchedulerSecret();
    if (secret && isContinuousChainEnabled()) {
      const origin = request.nextUrl.origin;
      after(() => fireSchedulerLink({ origin, secret, idleDepth: 0 }));
    }
    return NextResponse.json({ question: result.question }, { headers: PRIVATE });
  } catch (error) {
    if (error instanceof OwnerQuestionError) {
      return NextResponse.json({ error: error.message }, { status: error.status, headers: PRIVATE });
    }
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error.message }, { status: 400, headers: PRIVATE });
    }
    log.error("Failed to answer question:", error);
    return NextResponse.json({ error: "Could not record your answer." }, { status: 500, headers: PRIVATE });
  }
}
