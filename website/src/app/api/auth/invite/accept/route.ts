import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { createAssistantForNewMember } from "@/lib/business-accounts/assistant-runtime";
import { BusinessIdentityError, memberDocumentId } from "@/lib/business-accounts/ids";
import { businessAccountsFor } from "@/lib/business-accounts/runtime";
import { BusinessAccountsError } from "@/lib/business-accounts/service";
import { createRateLimiter } from "@/lib/redis";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("InviteAcceptApi");
const limiter = createRateLimiter({ tokens: 10, window: "10 m", prefix: "@rearvy/invite-accept" });

function clientAddress(request: NextRequest) {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}

/**
 * Redeems a one-time invite: the person picks their employee name and
 * password and an account is created. No sign-in is needed (the token is the
 * credential), so the response never says whether a token existed.
 */
export async function POST(request: NextRequest) {
  const limit = await limiter.limit(clientAddress(request));
  if (!limit.success) {
    return NextResponse.json({ error: "Too many attempts. Please wait and try again." }, { status: 429 });
  }

  try {
    const body = await readJsonRecord(request);
    const result = await businessAccountsFor("invite-accept").acceptInvite({
      token: body.token,
      employeeName: body.employeeName,
      password: body.password,
    });
    // Every new member gets their own unnamed assistant. A failure here must not
    // undo the account that was just created, so it is logged and the person can
    // be given an assistant later.
    try {
      await createAssistantForNewMember(result.businessId, memberDocumentId(result.businessId, result.employeeName));
    } catch (assistantError) {
      log.error("Creating the new member's assistant failed:", assistantError);
    }
    return NextResponse.json(result, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (isRequestBodyError(error)) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof BusinessIdentityError || error instanceof BusinessAccountsError) {
      return NextResponse.json(
        { error: error.message },
        { status: error instanceof BusinessAccountsError ? error.status : 400 }
      );
    }
    log.error("Invite acceptance failed:", error);
    return NextResponse.json({ error: "Unable to complete the invite." }, { status: 500 });
  }
}
