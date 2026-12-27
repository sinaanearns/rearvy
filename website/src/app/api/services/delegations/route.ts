import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import { listServiceDelegations } from "@/lib/services-api/hosted-calls-deps";

export const runtime = "nodejs";

const log = createServerLogger("ServiceDelegationsApi");

/** Which apps may use which services for this person without asking first. */
export async function GET(request: NextRequest) {
  try {
    const { user, error } = await requireAuth(request);
    if (error) return error;
    return NextResponse.json(
      { delegations: await listServiceDelegations(user.uid) },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    log.error("Unable to list service delegations:", error);
    return NextResponse.json({ error: "Unable to load app permissions." }, { status: 500 });
  }
}
