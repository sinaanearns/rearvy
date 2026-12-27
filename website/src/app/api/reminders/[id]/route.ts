import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { applyReminderAction, parseReminderAction, reminderErrorStatus } from "@/lib/reminders/actions";
import { ReminderError } from "@/lib/reminders/store";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";

const log = createServerLogger("RemindersApi");
const PRIVATE = { "Cache-Control": "private, no-store" };

type Context = { params: Promise<{ id: string }> };

/** Snooze, complete or dismiss one of the signed-in user's reminders. */
export async function POST(request: NextRequest, { params }: Context) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const { id } = await params;
    const action = parseReminderAction(await readJsonRecord(request));
    const reminder = await applyReminderAction(adminDb, auth.user.uid, id, action);
    return NextResponse.json({ reminder }, { headers: PRIVATE });
  } catch (error) {
    if (error instanceof ReminderError) {
      return NextResponse.json({ error: error.message }, { status: reminderErrorStatus(error), headers: PRIVATE });
    }
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error.message }, { status: 400, headers: PRIVATE });
    }
    log.error("Failed to update reminder:", error);
    return NextResponse.json({ error: "The reminder could not be updated." }, { status: 500, headers: PRIVATE });
  }
}
