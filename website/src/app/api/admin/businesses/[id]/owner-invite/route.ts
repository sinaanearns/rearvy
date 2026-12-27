import { NextRequest, NextResponse } from "next/server";

import { BusinessIdentityError } from "@/lib/business-accounts/ids";
import { PLATFORM_ADMIN_ACTOR, businessAccountsFor } from "@/lib/business-accounts/runtime";
import { BusinessAccountsError } from "@/lib/business-accounts/service";
import { createServerLogger } from "@/lib/server-logger";
import { isAdminRequestAuthorized } from "@/lib/security/admin-auth";

const log = createServerLogger("AdminOwnerInviteApi");

/**
 * Issues a fresh one-time owner invite, revoking any earlier pending one. The
 * token is in this response only: it is stored as a hash and cannot be read
 * again, so the admin must copy the link now.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!isAdminRequestAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const { id } = await context.params;
    const { token, invite } = await businessAccountsFor(PLATFORM_ADMIN_ACTOR).issueOwnerInvite(id);
    const origin = request.nextUrl.origin;
    return NextResponse.json(
      {
        inviteUrl: `${origin}/invite/${token}`,
        expiresAt: invite.expiresAt,
        businessId: invite.businessId,
      },
      { status: 201, headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    if (error instanceof BusinessIdentityError) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof BusinessAccountsError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    log.error("Owner invite failed:", error);
    return NextResponse.json({ error: "Unable to create the invite." }, { status: 500 });
  }
}
