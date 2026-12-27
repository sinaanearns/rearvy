import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { readJsonRecord } from "@/lib/api/request-body";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import { reviewAndResumeMissionAction } from "@/lib/work/agent/agent-approval-flow";
import { WorkMissionValidationError } from "@/lib/work/missions";

export const runtime = "nodejs";

const log = createServerLogger("WorkMissionActionApi");
const requestSchema = z.object({ action: z.enum(["approve", "reject"]) }).strict();

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; requestId: string }> }
) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  try {
    const [{ id, requestId }, body] = await Promise.all([
      params,
      readJsonRecord(request),
    ]);
    const parsed = requestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid action review." },
        { status: 422 }
      );
    }
    const isDesktopApp =
      request.headers.get("x-rearvy-desktop") === "1" ||
      (request.headers.get("user-agent") || "")
        .toLowerCase()
        .includes("electron");
    const result = await reviewAndResumeMissionAction(adminDb, auth.user.uid, {
      missionId: id,
      requestId,
      action: parsed.data.action,
      isDesktopApp,
    });
    if (!result) {
      return NextResponse.json({ error: "Action request not found." }, { status: 404 });
    }
    return NextResponse.json(
      result,
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    if (error instanceof WorkMissionValidationError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    log.error("Mission action review failed:", error);
    return NextResponse.json(
      { error: "The action review could not be completed safely." },
      { status: 500 }
    );
  }
}
