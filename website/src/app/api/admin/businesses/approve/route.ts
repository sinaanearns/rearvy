import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { createAssistantForNewMember } from "@/lib/business-accounts/assistant-runtime";
import { PLATFORM_ADMIN_ACTOR, adoptExistingUserFor } from "@/lib/business-accounts/runtime";
import { BusinessAccountsError } from "@/lib/business-accounts/service";
import { createServerLogger } from "@/lib/server-logger";
import { isAdminRequestAuthorized } from "@/lib/security/admin-auth";

export const runtime = "nodejs";

const log = createServerLogger("AdminBusinessApproveApi");

/**
 * Approves someone who already signs in to Rearvy as the owner of a new
 * business account. Body: { uid, businessId, businessName, platformCeilingUsdMonthly }.
 * They keep their own login; they are signed out once so their new access applies.
 * Platform admin only.
 */
export async function POST(request: NextRequest) {
  if (!isAdminRequestAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const body = await readJsonRecord(request);
    const { business, member } = await adoptExistingUserFor(PLATFORM_ADMIN_ACTOR)({
      uid: body.uid,
      businessId: body.businessId,
      businessName: body.businessName,
      platformCeilingUsdMonthly: body.platformCeilingUsdMonthly ?? 0,
    });
    // Like an invited owner, they get their assistant ready to name.
    await createAssistantForNewMember(business.id, member.id).catch((error) => log.warn("Could not prepare the assistant:", error));
    return NextResponse.json({ business, memberId: member.id }, { status: 201 });
  } catch (error) {
    if (isRequestBodyError(error)) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof BusinessAccountsError) return NextResponse.json({ error: error.message }, { status: error.status });
    log.error("Approving a business account failed:", error);
    return NextResponse.json({ error: "Unable to complete the request." }, { status: 500 });
  }
}
