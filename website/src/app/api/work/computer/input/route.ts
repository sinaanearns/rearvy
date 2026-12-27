import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import { agentLimitResponse } from "@/lib/work/agent/agent-http";
import { runAgentDesktopStep } from "@/lib/work/agent/computer/desktop/agent-desktop";
import { DESKTOP_MAX_ACTIONS_PER_CALL, type DesktopAction } from "@/lib/work/agent/computer/desktop/desktop-driver";

export const runtime = "nodejs";
export const maxDuration = 60;

const log = createServerLogger("WorkComputerInputApi");
const PRIVATE = { "Cache-Control": "private, no-store" };

/** What the owner can do by hand on the screen: click, scroll, type, press keys. Each is checked again by the desktop. */
const OWNER_ACTIONS = new Set(["click", "scroll", "type", "key"]);

export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const body = await readJsonRecord(request);
    // "Start the computer": no action, just bring it up and take its first screenshot.
    if (body.wake === true) {
      await runAgentDesktopStep(adminDb, auth.user.uid, { actions: [] });
      return NextResponse.json({ performed: 0, error: null }, { headers: PRIVATE });
    }
    const actions = Array.isArray(body.actions) ? body.actions : [];
    if (
      actions.length === 0 ||
      actions.length > DESKTOP_MAX_ACTIONS_PER_CALL ||
      !actions.every((action) => action && typeof action === "object" && OWNER_ACTIONS.has((action as { type?: string }).type ?? ""))
    ) {
      return NextResponse.json({ error: "Send a click, scroll, type or key action." }, { status: 400, headers: PRIVATE });
    }
    const result = await runAgentDesktopStep(adminDb, auth.user.uid, { actions: actions as DesktopAction[] });
    return NextResponse.json({ performed: result.performed, error: result.error }, { headers: PRIVATE });
  } catch (error) {
    if (isRequestBodyError(error)) return NextResponse.json({ error: error.message }, { status: 400, headers: PRIVATE });
    if (error instanceof RangeError) return NextResponse.json({ error: error.message }, { status: 400, headers: PRIVATE });
    const limited = agentLimitResponse(error);
    if (limited) return limited;
    log.error("Owner input to the computer failed:", error);
    return NextResponse.json({ error: "The computer could not do that." }, { status: 502, headers: PRIVATE });
  }
}
