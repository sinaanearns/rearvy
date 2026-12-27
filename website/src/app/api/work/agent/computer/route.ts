import { NextRequest, NextResponse } from "next/server";

import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import { resetAgentComputer } from "@/lib/work/agent/computer/agent-computer";
import { getAgentComputerStatus } from "@/lib/work/agent/computer/computer-router";

export const runtime = "nodejs";

const log = createServerLogger("WorkAgentComputerApi");

/**
 * What the agent can compute on right now: its own cloud computer (with the
 * time left this month) and the owner's PC if Rearvy Desktop is paired and
 * online, plus where each kind of work would run. Read-only, and available
 * even when an allowance is spent so the owner can always see why.
 */
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  try {
    const status = await getAgentComputerStatus(adminDb, auth.user.uid);
    return NextResponse.json(status, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    log.error("Failed to read the agent computer status:", error);
    return NextResponse.json(
      { error: "Failed to read your agent's computer status." },
      { status: 500 }
    );
  }
}

/**
 * Deletes the agent's cloud computer and every file saved on it. Never gated
 * by an allowance or an entitlement: an owner can always clear their own data.
 */
export async function DELETE(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  try {
    const result = await resetAgentComputer(adminDb, auth.user.uid);
    return NextResponse.json(
      { deleted: result.deleted },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    log.error("Failed to delete the agent computer:", error);
    return NextResponse.json(
      { error: "Failed to delete your agent's computer." },
      { status: 500 }
    );
  }
}
