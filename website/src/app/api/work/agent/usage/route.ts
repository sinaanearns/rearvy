import { NextRequest, NextResponse } from "next/server";

import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import { AGENT_MAX_OPEN_TASKS } from "@/lib/work/agent/agent-config";
import { resolveAgentEntitlement } from "@/lib/work/agent/agent-entitlement";
import { getAgentProfile } from "@/lib/work/agent/agent-profile";
import { getAgentUsageSummary } from "@/lib/work/agent/agent-usage-ledger";

export const runtime = "nodejs";

const log = createServerLogger("WorkAgentUsageApi");

/**
 * The owner's read-only view of their agent's allowance: what tier they are on,
 * how much of each monthly limit is used, and when it resets. It never writes,
 * and it stays available when work is paused by a limit, so a user can always
 * see why.
 */
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  try {
    const entitlement = await resolveAgentEntitlement(adminDb, auth.user.uid);
    const [profile, usage] = await Promise.all([
      getAgentProfile(adminDb, auth.user.uid),
      getAgentUsageSummary(adminDb, auth.user.uid, entitlement.allowance),
    ]);
    return NextResponse.json(
      {
        agent: profile ? { id: profile.user_id, name: profile.name } : null,
        entitlement: {
          tier: entitlement.tier,
          sponsored: entitlement.sponsored,
          code: entitlement.code,
          reason: entitlement.reason,
        },
        limits: {
          concurrentTasks: entitlement.concurrentTasks,
          openTasks: AGENT_MAX_OPEN_TASKS,
          activeSchedules: entitlement.sponsored
            ? entitlement.allowance.activeSchedules
            : null,
        },
        usage: entitlement.sponsored ? usage : null,
      },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    log.error("Failed to load agent usage:", error);
    return NextResponse.json(
      { error: "Failed to load your agent's usage." },
      { status: 500 }
    );
  }
}
