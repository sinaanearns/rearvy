import { NextRequest, NextResponse } from "next/server";

import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import { getCoworker } from "@/lib/work/coworkers/coworker-store";
import { buildLiveFeed } from "@/lib/work/live/live-feed";
import { listWorkMissions } from "@/lib/work/mission-store";
import { workDisplayReads } from "@/lib/work/display-read-cache";

export const runtime = "nodejs";

const log = createServerLogger("WorkCoworkerLiveApi");
const PRIVATE = { "Cache-Control": "private, no-store" };

/** What this worker is doing right now: its running cycle, steps and their results. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const { id } = await params;
    const worker = await getCoworker(adminDb, auth.user.uid, id);
    if (!worker) return NextResponse.json({ error: "Not found." }, { status: 404, headers: PRIVATE });
    const feed = await workDisplayReads.read(adminDb, auth.user.uid, ["live", worker.id, String(worker.is_default)], async () => {
      const missions = await listWorkMissions(adminDb, auth.user.uid, 50, worker.is_default ? undefined : worker.id);
      return buildLiveFeed(adminDb, auth.user.uid, missions, { id: worker.id, isDefault: worker.is_default });
    });
    return NextResponse.json({ feed }, { headers: PRIVATE });
  } catch (error) {
    log.error("Failed to build the live feed:", error);
    return NextResponse.json({ error: "Could not load what it is doing." }, { status: 500, headers: PRIVATE });
  }
}
