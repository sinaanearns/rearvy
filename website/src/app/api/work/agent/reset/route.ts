import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import { resetAgent } from "@/lib/work/agent/agent-reset";

export const runtime = "nodejs";

const log = createServerLogger("WorkAgentResetApi");
const PRIVATE = { "Cache-Control": "private, no-store" };

/**
 * Stops the agent's work and permanently deletes its conversation, tasks,
 * schedules, memories, browser contexts, artifacts, channel bindings and cloud
 * computer. Never gated by an allowance or an entitlement. The body must say
 * `{ "confirm": "reset" }` so a stray request cannot erase an account's agent.
 */
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  try {
    const body = await readJsonRecord(request);
    if (body.confirm !== "reset") {
      return NextResponse.json(
        { error: 'Send {"confirm":"reset"} to delete your agent\'s data.' },
        { status: 422, headers: PRIVATE }
      );
    }
    const result = await resetAgent(adminDb, auth.user.uid);
    log.info(
      `Agent reset for ${auth.user.uid}: ${result.missionsDeleted} tasks, ${result.recordsDeleted} records, ${result.failures.length} failures.`
    );
    return NextResponse.json(result, {
      status: result.failures.length === 0 ? 200 : 207,
      headers: PRIVATE,
    });
  } catch (error) {
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error.message }, { status: 400, headers: PRIVATE });
    }
    log.error("Failed to reset the agent:", error);
    return NextResponse.json(
      { error: "Failed to reset your agent." },
      { status: 500, headers: PRIVATE }
    );
  }
}
