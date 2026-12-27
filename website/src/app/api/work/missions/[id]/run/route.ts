import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { readJsonRecord } from "@/lib/api/request-body";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import { agentLimitResponse } from "@/lib/work/agent/agent-http";
import { notifyAgentCycle } from "@/lib/work/agent/agent-notifications";
import { runMissionCycle } from "@/lib/work/mission-runtime";
import { queueManualMissionCycle, recoverExpiredMissionCycle } from "@/lib/work/mission-scheduler";
import { getWorkMission } from "@/lib/work/mission-store";
import { WorkMissionValidationError } from "@/lib/work/missions";

export const runtime = "nodejs";

const log = createServerLogger("WorkMissionRunApi");
const requestSchema = z
  .object({ expectedVersion: z.number().int().min(1) })
  .strict();

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  try {
    const [{ id }, body] = await Promise.all([params, readJsonRecord(request)]);
    const parsed = requestSchema.safeParse(body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return NextResponse.json(
        { error: issue?.message || "Invalid mission run request." },
        { status: 422 }
      );
    }

    // A cycle whose worker died (a reload, a crash, a closed tab) keeps its lease
    // until it expires, and only the scheduler would ever free it. Free it here
    // so a stalled task restarts the next time anything asks it to run. A no-op
    // when the lease is still live.
    await recoverExpiredMissionCycle(adminDb, id).catch(() => null);

    const claim = await queueManualMissionCycle(
      adminDb,
      auth.user.uid,
      id,
      parsed.data.expectedVersion
    );
    if (!claim) {
      const mission = await getWorkMission(adminDb, auth.user.uid, id);
      if (!mission) {
        return NextResponse.json({ error: "Mission not found." }, { status: 404 });
      }
      return NextResponse.json(
        {
          error:
            "Mission is not ready for a cycle. It may be paused, already running, out of budget, or missing an approved plan.",
        },
        { status: 409 }
      );
    }

    const result = await runMissionCycle(adminDb, {
      missionId: claim.mission.id,
      cycleId: claim.cycle.id,
      workerId: claim.cycle.worker_id,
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
    const limited = agentLimitResponse(error);
    if (limited) return limited;
    if (error instanceof WorkMissionValidationError) {
      const status = /version conflict|lease|already|stale/i.test(error.message)
        ? 409
        : 422;
      return NextResponse.json({ error: error.message }, { status });
    }
    log.error("Manual mission cycle failed:", error);
    return NextResponse.json(
      { error: "The mission cycle failed. Its durable state is available for recovery." },
      { status: 500 }
    );
  }
}
