import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import {
  AgentProfileValidationError,
  ensureAgentProfile,
  renameAgentProfile,
} from "@/lib/work/agent/agent-profile";

export const runtime = "nodejs";

const log = createServerLogger("WorkAgentProfileApi");
const PRIVATE = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  try {
    const profile = await ensureAgentProfile(adminDb, auth.user.uid, {
      tenantId: auth.user.uid,
    });
    return NextResponse.json({ profile }, { headers: PRIVATE });
  } catch (error) {
    log.error("Failed to load agent profile:", error);
    return NextResponse.json(
      { error: "Failed to load your agent." },
      { status: 500, headers: PRIVATE }
    );
  }
}

export async function PATCH(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  try {
    const body = await readJsonRecord(request);
    const profile = await renameAgentProfile(adminDb, auth.user.uid, {
      name: body.name,
      expectedVersion: body.expectedVersion,
    });
    return NextResponse.json({ profile }, { headers: PRIVATE });
  } catch (error) {
    if (error instanceof AgentProfileValidationError || isRequestBodyError(error)) {
      return NextResponse.json(
        { error: error.message },
        { status: error instanceof AgentProfileValidationError ? error.status : 400, headers: PRIVATE }
      );
    }
    log.error("Failed to rename agent:", error);
    return NextResponse.json(
      { error: "Failed to rename your agent." },
      { status: 500, headers: PRIVATE }
    );
  }
}
