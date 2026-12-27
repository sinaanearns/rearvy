import { NextRequest, NextResponse } from "next/server";

import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { requireAuth } from "@/lib/firebase/middleware";
import { normalizeMissionCycle } from "@/lib/work/mission-runtime-contracts";
import { getWorkMission } from "@/lib/work/mission-store";
import { accountMissionBudget } from "@/lib/work/mission-evaluator";
import { detectMissionAlerts } from "@/lib/work/mission-observability";

export const runtime = "nodejs";

const MAX_CYCLES = 25;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const { id } = await params;
  const mission = await getWorkMission(adminDb, auth.user.uid, id);
  if (!mission) {
    return NextResponse.json({ error: "Mission not found." }, { status: 404 });
  }

  const snapshot = await adminDb
    .collection(COLLECTIONS.WORK_MISSION_CYCLES)
    .where("user_id", "==", auth.user.uid)
    .where("mission_id", "==", id)
    .orderBy("created_at", "desc")
    .limit(MAX_CYCLES)
    .get();

  const cycles = snapshot.docs.flatMap((document) => {
    try {
      const cycle = normalizeMissionCycle(document.id, document.data());
      return cycle.user_id === auth.user.uid && cycle.mission_id === id
        ? [
            {
              id: cycle.id,
              status: cycle.status,
              cycle_type: cycle.cycle_type,
              created_at: cycle.created_at,
              started_at: cycle.started_at,
              finished_at: cycle.finished_at,
              lease_expires_at: cycle.lease_expires_at,
              action_count: cycle.action_ids.length,
              receipt_count: cycle.receipt_ids.length,
            },
          ]
        : [];
    } catch {
      return [];
    }
  });

  const now = new Date().toISOString();
  const alerts = detectMissionAlerts(
    {
      mission,
      cycles: cycles.map((cycle) => ({
        id: cycle.id,
        status: cycle.status,
        lease_expires_at: cycle.lease_expires_at,
        receipt_ids: [],
        action_ids: Array.from({ length: cycle.action_count }, (_, index) =>
          `${cycle.id}:action:${index}`
        ),
      })),
    },
    now
  );

  return NextResponse.json(
    {
      mission_id: mission.id,
      generated_at: now,
      budget: accountMissionBudget(mission),
      recovery: {
        consecutive_failures: mission.consecutive_failures,
        next_wake_at: mission.next_wake_at,
        lease_owner: mission.lease_owner,
        lease_expires_at: mission.lease_expires_at,
        active_cycle_id: mission.active_cycle_id,
      },
      cycles,
      alerts,
    },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}
