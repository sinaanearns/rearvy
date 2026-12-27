import { NextRequest, NextResponse } from "next/server";

import { listApprovablePeople } from "@/lib/business-accounts/runtime";
import { createServerLogger } from "@/lib/server-logger";
import { isAdminRequestAuthorized } from "@/lib/security/admin-auth";

export const runtime = "nodejs";

const log = createServerLogger("AdminBusinessPeopleApi");

/**
 * Everyone who has signed in to Rearvy and is not part of a business yet, so the
 * platform admin can approve them as a business account. Optional `q` searches
 * by name or email. Platform admin only.
 */
export async function GET(request: NextRequest) {
  if (!isAdminRequestAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const people = await listApprovablePeople({ query: request.nextUrl.searchParams.get("q") ?? "" });
    return NextResponse.json({ people }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    log.error("Listing people for approval failed:", error);
    return NextResponse.json({ error: "Unable to load people." }, { status: 500 });
  }
}
