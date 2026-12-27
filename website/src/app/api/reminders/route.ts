import { NextRequest, NextResponse } from "next/server";

import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { listPendingReminders } from "@/lib/reminders/store";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";

const log = createServerLogger("RemindersApi");
const PRIVATE = { "Cache-Control": "private, no-store" };

/**
 * The signed-in user's open reminders, soonest first. The desktop dock polls
 * this and shows each one when its time arrives. `now` lets the client compare
 * against the server's clock instead of trusting its own.
 */
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const reminders = await listPendingReminders(adminDb, auth.user.uid, 50);
    return NextResponse.json({ reminders, now: new Date().toISOString() }, { headers: PRIVATE });
  } catch (error) {
    log.error("Failed to list reminders:", error);
    return NextResponse.json({ error: "Reminders could not be loaded." }, { status: 500, headers: PRIVATE });
  }
}
