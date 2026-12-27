import { NextRequest, NextResponse } from "next/server";

import { readJsonRecord } from "@/lib/api/request-body";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import { getCoworker } from "@/lib/work/coworkers/coworker-store";
import { agentLimitResponse } from "@/lib/work/agent/agent-http";
import {
  createWorkMission,
  listWorkMissions,
} from "@/lib/work/mission-store";
import { listPendingMissionActionRequests } from "@/lib/work/mission-action-store";
import { listCurrentMissionPlans } from "@/lib/work/mission-plan-store";
import { listRecentMissionCycles } from "@/lib/work/mission-cycle-store";
import { WorkMissionValidationError } from "@/lib/work/missions";
import { readMissionListDetails } from "@/lib/work/mission-list-view";

export const runtime = "nodejs";

const log = createServerLogger("WorkMissionApi");

function errorResponse(error: unknown, fallback: string) {
  const limited = agentLimitResponse(error);
  if (limited) return limited;
  if (error instanceof WorkMissionValidationError) {
    return NextResponse.json({ error: error.message }, { status: 422 });
  }
  if (error instanceof Error && /request body|json body/i.test(error.message)) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  log.error(fallback, error);
  return NextResponse.json({ error: fallback }, { status: 500 });
}

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  try {
    const parsedLimit = Number(request.nextUrl.searchParams.get("limit") || 50);
    const missions = await listWorkMissions(
      adminDb,
      auth.user.uid,
      Number.isFinite(parsedLimit) ? parsedLimit : 50
    );
    const { plans, cycles, actionRequests } = await readMissionListDetails(request.nextUrl.searchParams.get("view"), {
      plans: () => listCurrentMissionPlans(adminDb, auth.user.uid, missions).catch((error) => {
        log.warn("Mission plans are temporarily unavailable:", error);
        return [];
      }),
      cycles: () => listRecentMissionCycles(
        adminDb,
        auth.user.uid,
        Math.min(Math.max(missions.length * 3, 1), 100)
      ).catch((error) => {
        log.warn("Mission cycle history is temporarily unavailable:", error);
        return [];
      }),
      actionRequests: () => listPendingMissionActionRequests(adminDb, auth.user.uid).catch((error) => {
        log.warn("Mission action approvals are temporarily unavailable:", error);
        return [];
      }),
    });
    return NextResponse.json(
      { missions, plans, cycles, actionRequests },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    return errorResponse(error, "Failed to load autonomous missions.");
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  try {
    const { coworkerId, ...contract } = await readJsonRecord(request);
    // A task can be filed under one of the owner's workers. It is not part of
    // the contract, so it is verified here instead of being trusted from it.
    let ownedCoworkerId: string | null = null;
    if (coworkerId !== undefined && coworkerId !== null) {
      const coworker =
        typeof coworkerId === "string"
          ? await getCoworker(adminDb, auth.user.uid, coworkerId)
          : null;
      if (!coworker) {
        return NextResponse.json({ error: "Worker not found." }, { status: 404 });
      }
      ownedCoworkerId = coworker.id;
    }
    const mission = await createWorkMission(adminDb, auth.user.uid, contract, {
      tenantId: auth.user.uid,
      coworkerId: ownedCoworkerId,
    });
    return NextResponse.json(
      { mission },
      {
        status: 201,
        headers: { "Cache-Control": "private, no-store" },
      }
    );
  } catch (error) {
    return errorResponse(error, "Failed to create autonomous mission.");
  }
}
