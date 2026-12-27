import { NextRequest, NextResponse } from "next/server";

import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import { notifyAgentCycle } from "@/lib/work/agent/agent-notifications";
import { reconcileMissionExternalAction } from "@/lib/work/mission-runtime";
import { getWorkMission } from "@/lib/work/mission-store";
import { WorkMissionValidationError } from "@/lib/work/missions";

export const runtime = "nodejs";

const log = createServerLogger("WorkMissionReconcileApi");

/** A cycle keeps its lease for 30 minutes while external work runs. */
const EXTERNAL_WAIT_MINUTES = 30;

/**
 * Reconciles a mission cycle that is waiting on browser or paired-device work.
 *
 * This is safe to call repeatedly: while the external side is still working the
 * call is a no-op, and once a terminal result exists the action's receipt is
 * finalized exactly once before the cycle resumes.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  try {
    const { id } = await params;
    const mission = await getWorkMission(adminDb, auth.user.uid, id);
    if (!mission) {
      return NextResponse.json({ error: "Mission not found." }, { status: 404 });
    }
    if (mission.status !== "waiting_external" || !mission.active_cycle_id) {
      return NextResponse.json(
        {
          mission,
          resumed: false,
          reason: "The mission is not waiting on external work.",
        },
        { headers: { "Cache-Control": "private, no-store" } }
      );
    }
    if (!mission.lease_owner) {
      return NextResponse.json(
        { error: "The waiting mission has no worker lease to resume." },
        { status: 409 }
      );
    }

    // A wait that outlived its lease is reconciled as a timeout rather than
    // left parked forever.
    const timedOut = Boolean(
      mission.lease_expires_at &&
        new Date(mission.lease_expires_at).getTime() +
          EXTERNAL_WAIT_MINUTES * 60_000 <
          Date.now()
    );

    const result = await reconcileMissionExternalAction(adminDb, {
      missionId: mission.id,
      cycleId: mission.active_cycle_id,
      workerId: mission.lease_owner,
      timedOut,
      isDesktopApp:
        request.headers.get("x-rearvy-desktop") === "1" ||
        (request.headers.get("user-agent") || "")
          .toLowerCase()
          .includes("electron"),
    });
    await notifyAgentCycle(adminDb, result.mission, result.cycle);
    return NextResponse.json(result, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    if (error instanceof WorkMissionValidationError) {
      const status = /not found/i.test(error.message) ? 404 : 409;
      return NextResponse.json({ error: error.message }, { status });
    }
    log.error("Mission external reconciliation failed:", error);
    return NextResponse.json(
      {
        error:
          "Reconciliation failed. The action receipt remains the record of what happened.",
      },
      { status: 500 }
    );
  }
}
