import { NextRequest, NextResponse } from "next/server";

import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { loadBusinessStatus } from "@/lib/insights/status-loader";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";

const log = createServerLogger("InsightsStatusApi");

/** How the business, the AI employees and the customers stand right now. Read-only. */
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  try {
    const status = await loadBusinessStatus(adminDb, auth.user.uid);
    return NextResponse.json({ status }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    log.error("Loading the business status failed:", error);
    return NextResponse.json({ error: "Could not load your business status." }, { status: 500 });
  }
}
