import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { BusinessIdentityError } from "@/lib/business-accounts/ids";
import { PLATFORM_ADMIN_ACTOR, businessAccountsFor, businessStore } from "@/lib/business-accounts/runtime";
import { BusinessAccountsError } from "@/lib/business-accounts/service";
import { createServerLogger } from "@/lib/server-logger";
import { isAdminRequestAuthorized } from "@/lib/security/admin-auth";

const log = createServerLogger("AdminBusinessesApi");

function errorResponse(error: unknown) {
  if (isRequestBodyError(error)) return NextResponse.json({ error: error.message }, { status: 400 });
  if (error instanceof BusinessIdentityError) return NextResponse.json({ error: error.message }, { status: 400 });
  if (error instanceof BusinessAccountsError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  log.error("Business accounts admin request failed:", error);
  return NextResponse.json({ error: "Unable to complete the request." }, { status: 500 });
}

/** Lists businesses with their pending-invite state. Platform admin only. */
export async function GET(request: NextRequest) {
  if (!isAdminRequestAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const store = businessStore();
    const businesses = await store.listBusinesses();
    const items = await Promise.all(
      businesses.map(async (business) => {
        const invites = await store.listInvites(business.id);
        const now = Date.now();
        const ownerInviteActive = invites.some(
          (invite) => invite.role === "owner" && invite.status === "pending" && Date.parse(invite.expiresAt) > now
        );
        const ownerAccepted = invites.some((invite) => invite.role === "owner" && invite.status === "consumed");
        return { ...business, ownerInviteActive, ownerAccepted };
      })
    );
    return NextResponse.json({ items });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Creates a business with no owner yet. Platform admin only. */
export async function POST(request: NextRequest) {
  if (!isAdminRequestAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const body = await readJsonRecord(request);
    const business = await businessAccountsFor(PLATFORM_ADMIN_ACTOR).createBusiness({
      id: body.id,
      name: body.name,
      platformCeilingUsdMonthly: body.platformCeilingUsdMonthly ?? 0,
    });
    return NextResponse.json({ business }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
