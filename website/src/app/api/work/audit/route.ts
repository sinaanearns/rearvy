import { NextRequest, NextResponse } from "next/server";

import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import { listAuditEvents } from "@/lib/work/audit/audit-feed";
import { defaultCoworkerId } from "@/lib/work/coworkers/coworker-store";
import { listWorkMissions } from "@/lib/work/mission-store";

export const runtime = "nodejs";

const log = createServerLogger("WorkAuditApi");
const PRIVATE = { "Cache-Control": "private, no-store" };
const COWORKER_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,239}$/;

/**
 * The owner's audit trail: every action their workers took, were refused, or
 * are waiting on, read from the action receipts. `?coworkerId=` narrows it.
 */
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const coworkerId = request.nextUrl.searchParams.get("coworkerId");
  if (coworkerId !== null && !COWORKER_ID.test(coworkerId)) {
    return NextResponse.json({ error: "Invalid id." }, { status: 400, headers: PRIVATE });
  }
  const parsedLimit = Number(request.nextUrl.searchParams.get("limit") || 100);

  try {
    const missions = await listWorkMissions(adminDb, auth.user.uid, 50);
    const events = await listAuditEvents(adminDb, auth.user.uid, missions, {
      ...(coworkerId ? { coworkerId } : {}),
      includeUnassigned: coworkerId === defaultCoworkerId(auth.user.uid),
      limit: Number.isFinite(parsedLimit) ? parsedLimit : 100,
    });
    return NextResponse.json({ events }, { headers: PRIVATE });
  } catch (error) {
    log.error("Failed to load the audit trail:", error);
    return NextResponse.json(
      { error: "Failed to load your audit trail." },
      { status: 500, headers: PRIVATE }
    );
  }
}
