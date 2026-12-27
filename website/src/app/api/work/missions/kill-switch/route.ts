import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { readJsonRecord } from "@/lib/api/request-body";
import { adminDb } from "@/lib/firebase/admin";
import { requireRearvyAdmin } from "@/lib/firebase/admin-authorization";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import {
  loadMissionKillSwitches,
  setMissionKillSwitch,
  type MissionKillSwitchScope,
} from "@/lib/work/mission-kill-switch";
import { getWorkMission } from "@/lib/work/mission-store";
import { WorkMissionValidationError } from "@/lib/work/missions";

export const runtime = "nodejs";

const log = createServerLogger("WorkMissionKillSwitchApi");

const requestSchema = z
  .object({
    scope: z.enum(["global", "provider", "tenant", "user", "mission"]),
    targetId: z.string().trim().min(1).max(240).nullish(),
    active: z.boolean(),
    reason: z.string().trim().min(1).max(500),
    expiresAt: z.string().datetime({ offset: true }).nullish(),
  })
  .strict();

/**
 * Scopes a user may set for themselves. Halting is always allowed; a user can
 * stop their own missions without an operator. Broader scopes are operator-only
 * because they affect other people's work.
 */
const SELF_SERVE_SCOPES: MissionKillSwitchScope[] = ["user", "mission"];

export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  try {
    const body = await readJsonRecord(request);
    const parsed = requestSchema.safeParse(body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return NextResponse.json(
        { error: issue?.message || "Invalid kill switch request." },
        { status: 422 }
      );
    }
    const input = parsed.data;

    if (!SELF_SERVE_SCOPES.includes(input.scope)) {
      const operator = await requireRearvyAdmin(request);
      if (operator.error) return operator.error;
    } else if (input.scope === "user") {
      // A user may only halt their own missions, never another account's.
      if (input.targetId && input.targetId !== auth.user.uid) {
        const operator = await requireRearvyAdmin(request);
        if (operator.error) return operator.error;
      }
    } else if (input.scope === "mission") {
      const mission = await getWorkMission(
        adminDb,
        auth.user.uid,
        input.targetId || ""
      );
      if (!mission) {
        return NextResponse.json({ error: "Mission not found." }, { status: 404 });
      }
    }

    const record = await setMissionKillSwitch(adminDb, {
      scope: input.scope,
      targetId:
        input.scope === "user" ? input.targetId || auth.user.uid : input.targetId,
      active: input.active,
      reason: input.reason,
      operatorId: auth.user.uid,
      expiresAt: input.expiresAt ?? null,
    });
    return NextResponse.json(
      { killSwitch: record },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    if (error instanceof WorkMissionValidationError) {
      return NextResponse.json({ error: error.message }, { status: 422 });
    }
    log.error("Failed to set a mission kill switch:", error);
    return NextResponse.json(
      { error: "The kill switch could not be updated." },
      { status: 500 }
    );
  }
}

/** Lists the switches that currently apply to one of the caller's missions. */
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  try {
    const missionId = new URL(request.url).searchParams.get("missionId");
    if (!missionId) {
      return NextResponse.json(
        { error: "A missionId is required." },
        { status: 422 }
      );
    }
    const mission = await getWorkMission(adminDb, auth.user.uid, missionId);
    if (!mission) {
      return NextResponse.json({ error: "Mission not found." }, { status: 404 });
    }
    const switches = await loadMissionKillSwitches(adminDb, {
      userId: mission.user_id,
      tenantId: mission.tenant_id,
      missionId: mission.id,
      providerIds: mission.capability_scope.mcp_server_ids,
    });
    return NextResponse.json(
      { killSwitches: switches.filter((entry) => entry.active) },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    log.error("Failed to read mission kill switches:", error);
    return NextResponse.json(
      { error: "Kill switch state is unavailable." },
      { status: 500 }
    );
  }
}
