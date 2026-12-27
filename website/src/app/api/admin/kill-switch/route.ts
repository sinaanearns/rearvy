import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { writeAuditEvent } from "@/lib/audit/writer";
import { platformKillSwitch } from "@/lib/platform/kill-switch-runtime";
import { createServerLogger } from "@/lib/server-logger";
import { isAdminRequestAuthorized } from "@/lib/security/admin-auth";

const log = createServerLogger("AdminKillSwitchApi");

/** The current state of the platform kill switch. Platform admin only. */
export async function GET(request: NextRequest) {
  if (!isAdminRequestAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json(await platformKillSwitch.status(), { headers: { "Cache-Control": "no-store" } });
}

/**
 * Pauses or resumes every paid action on the platform. Body: { paused, reason? }.
 * Takes effect at once for this server and within a few seconds elsewhere. Platform admin only.
 */
export async function PUT(request: NextRequest) {
  if (!isAdminRequestAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const body = await readJsonRecord(request);
    if (typeof body.paused !== "boolean") return NextResponse.json({ error: "paused must be true or false." }, { status: 400 });
    const state = await platformKillSwitch.set({ paused: body.paused, reason: typeof body.reason === "string" ? body.reason : "" });
    await writeAuditEvent({
      userId: "platform-admin",
      category: "platform",
      action: state.paused ? "kill_switch.pause" : "kill_switch.resume",
      resourceId: "kill_switch",
      metadata: { reason: state.reason },
      severity: "high",
    });
    return NextResponse.json(state);
  } catch (error) {
    if (isRequestBodyError(error)) return NextResponse.json({ error: error.message }, { status: 400 });
    log.error("Changing the kill switch failed:", error);
    return NextResponse.json({ error: "Unable to change the kill switch." }, { status: 500 });
  }
}
