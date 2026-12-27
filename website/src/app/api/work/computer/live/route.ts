import { NextRequest, NextResponse } from "next/server";

import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import { agentLimitResponse } from "@/lib/work/agent/agent-http";
import { runAgentDesktopStep } from "@/lib/work/agent/computer/desktop/agent-desktop";
import { liveViewUrl } from "@/lib/work/agent/computer/providers/oracle-live-ticket";

export const runtime = "nodejs";
export const maxDuration = 60;

const log = createServerLogger("WorkComputerLiveApi");
const PRIVATE = { "Cache-Control": "private, no-store" };

/**
 * The owner's live screen. Brings the computer up (under the same limits as any other use), then returns a
 * short-lived WebSocket address the browser's viewer connects to. 404 means this setup has no live view and the
 * panel keeps its still pictures.
 */
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const url = liveViewUrl(auth.user.uid);
    if (!url) return NextResponse.json({ error: "No live view here." }, { status: 404, headers: PRIVATE });
    await runAgentDesktopStep(adminDb, auth.user.uid, { actions: [] });
    return NextResponse.json({ url }, { headers: PRIVATE });
  } catch (error) {
    const limited = agentLimitResponse(error);
    if (limited) return limited;
    log.error("The live view could not start:", error);
    return NextResponse.json({ error: "The live view could not start." }, { status: 502, headers: PRIVATE });
  }
}
