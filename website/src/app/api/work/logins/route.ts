import { after, NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { chatRateLimitHeaders, checkChatRateLimit } from "@/lib/chat/rate-limit";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import { fireSchedulerLink, isContinuousChainEnabled } from "@/lib/work/continuous/continuous-chain";
import { listLoginHandles, LoginVaultError, saveLogin } from "@/lib/work/logins/login-vault";
import { answerAndNotify } from "@/lib/work/owner-questions/owner-question-service";
import { LOGIN_OPTION_ADDED, OwnerQuestionError } from "@/lib/work/owner-questions/owner-question-store";
import { getWorkSchedulerSecret } from "@/lib/work/scheduler-auth";

export const runtime = "nodejs";

const log = createServerLogger("WorkLoginsApi");
const PRIVATE = { "Cache-Control": "private, no-store" };

/** The sites you have saved a login for. Never a password. */
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    return NextResponse.json({ logins: await listLoginHandles(adminDb, auth.user.uid) }, { headers: PRIVATE });
  } catch (error) {
    log.error("Failed to list logins:", error);
    return NextResponse.json({ error: "Could not load your saved logins." }, { status: 500, headers: PRIVATE });
  }
}

/**
 * Saves a login for your workers to use. The password, and an authenticator
 * secret if you add one, are encrypted on arrival and never returned by any route. When it answers a worker's question,
 * pass `questionId` and the worker is told to carry on with it.
 */
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const rate = await checkChatRateLimit(`logins:${auth.user.uid}`);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again shortly." },
      { status: 429, headers: { ...PRIVATE, ...chatRateLimitHeaders(rate) } }
    );
  }

  try {
    const body = await readJsonRecord(request);
    const wantsAuthenticator = typeof body.totpSecret === "string" && body.totpSecret.trim() !== "";
    if (wantsAuthenticator && body.acknowledgeAuthenticator !== true) {
      // Keeping the second factor beside the password trades some of its protection for
      // convenience, so it is only stored after the owner says they understand that.
      return NextResponse.json(
        { error: "Confirm that your worker may use this authenticator code before saving it." },
        { status: 422, headers: PRIVATE }
      );
    }
    const login = await saveLogin(adminDb, auth.user.uid, {
      site: body.site,
      username: body.username,
      password: body.password,
      // Omitted keeps a saved secret, null removes it, a string replaces it.
      totpSecret: body.totpSecret === undefined || body.totpSecret === null ? body.totpSecret : String(body.totpSecret),
      source: "owner",
    });
    if (typeof body.questionId === "string" && body.questionId) {
      try {
        await answerAndNotify(adminDb, auth.user.uid, body.questionId, { optionId: LOGIN_OPTION_ADDED });
        const secret = getWorkSchedulerSecret();
        if (secret && isContinuousChainEnabled()) {
          const origin = request.nextUrl.origin;
          after(() => fireSchedulerLink({ origin, secret, idleDepth: 0 }));
        }
      } catch (error) {
        // The login is saved either way; a stale or already-answered question is not an error here.
        if (!(error instanceof OwnerQuestionError)) throw error;
      }
    }
    return NextResponse.json({ login }, { status: 201, headers: PRIVATE });
  } catch (error) {
    if (error instanceof LoginVaultError) {
      return NextResponse.json({ error: error.message }, { status: error.status, headers: PRIVATE });
    }
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error.message }, { status: 400, headers: PRIVATE });
    }
    log.error("Failed to save login:", error);
    return NextResponse.json({ error: "Could not save that login." }, { status: 500, headers: PRIVATE });
  }
}
