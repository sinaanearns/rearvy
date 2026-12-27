import { NextRequest, NextResponse } from "next/server";

import { businessAccountsFor } from "@/lib/business-accounts/runtime";
import { BusinessAccountsError } from "@/lib/business-accounts/service";
import { createRateLimiter } from "@/lib/redis";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("InviteInspectApi");
const limiter = createRateLimiter({ tokens: 30, window: "10 m", prefix: "@rearvy/invite-inspect" });

function clientAddress(request: NextRequest) {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}

/**
 * Says whether an invite sets up an owner or an employee, so the invite page
 * can show the right form. Reveals nothing else about the business.
 */
export async function GET(request: NextRequest, context: { params: Promise<{ token: string }> }) {
  const limit = await limiter.limit(clientAddress(request));
  if (!limit.success) {
    return NextResponse.json({ error: "Too many attempts. Please wait and try again." }, { status: 429 });
  }

  try {
    const { token } = await context.params;
    const { role } = await businessAccountsFor("invite-accept").inspectInvite(token);
    return NextResponse.json({ role }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof BusinessAccountsError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    log.error("Invite lookup failed:", error);
    return NextResponse.json({ error: "Unable to load the invite." }, { status: 500 });
  }
}
