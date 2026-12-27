import { NextRequest, NextResponse } from "next/server";

import { readJsonRecord } from "@/lib/api/request-body";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import { agentLimitResponse } from "@/lib/work/agent/agent-http";
import {
  controlWorkMission,
  deleteWorkMission,
  getWorkMission,
  setWorkMissionAutopilot,
  updateWorkMissionContract,
} from "@/lib/work/mission-store";
import {
  parseWorkMissionMutation,
  WorkMissionValidationError,
} from "@/lib/work/missions";

export const runtime = "nodejs";

const log = createServerLogger("WorkMissionDetailApi");

function errorResponse(error: unknown, fallback: string) {
  const limited = agentLimitResponse(error);
  if (limited) return limited;
  if (error instanceof WorkMissionValidationError) {
    const status = /version conflict/i.test(error.message) ? 409 : 422;
    return NextResponse.json({ error: error.message }, { status });
  }
  if (error instanceof Error && /request body|json body/i.test(error.message)) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  log.error(fallback, error);
  return NextResponse.json({ error: fallback }, { status: 500 });
}

export async function GET(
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
    return NextResponse.json(
      { mission },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    return errorResponse(error, "Failed to load autonomous mission.");
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  try {
    const [{ id }, body] = await Promise.all([
      params,
      readJsonRecord(request),
    ]);
    const mutation = parseWorkMissionMutation(body);
    // Authorizing and revoking unattended running are not control actions: they
    // carry the ceilings the caller is acknowledging, and the store compares
    // those against the mission's live budget before recording consent.
    const mission =
      mutation.action === "update_contract"
        ? await updateWorkMissionContract(
            adminDb,
            auth.user.uid,
            id,
            mutation.contract,
            { expectedVersion: mutation.expectedVersion }
          )
        : mutation.action === "authorize_autopilot"
          ? await setWorkMissionAutopilot(adminDb, auth.user.uid, id, {
              action: "authorize",
              expectedVersion: mutation.expectedVersion,
              acknowledgedModelCostLimitCents:
                mutation.acknowledgedModelCostLimitCents,
              acknowledgedExternalSpendLimitCents:
                mutation.acknowledgedExternalSpendLimitCents,
              acknowledgedFullAccess: mutation.acknowledgedFullAccess,
            })
          : mutation.action === "revoke_autopilot"
            ? await setWorkMissionAutopilot(adminDb, auth.user.uid, id, {
                action: "revoke",
                expectedVersion: mutation.expectedVersion,
              })
            : await controlWorkMission(
                adminDb,
                auth.user.uid,
                id,
                mutation.action,
                { expectedVersion: mutation.expectedVersion }
              );

    if (!mission) {
      return NextResponse.json({ error: "Mission not found." }, { status: 404 });
    }
    return NextResponse.json(
      { mission },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    return errorResponse(error, "Failed to update autonomous mission.");
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  try {
    const { id } = await params;
    const result = await deleteWorkMission(adminDb, auth.user.uid, id);
    if (!result) {
      return NextResponse.json({ error: "Mission not found." }, { status: 404 });
    }
    return NextResponse.json(
      { deleted: true, ...result },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    return errorResponse(error, "Failed to delete autonomous mission.");
  }
}
