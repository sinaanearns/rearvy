import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import {
  getNotificationPreferences,
  saveNotificationPreferences,
  updateAgentNotificationPreference,
} from "@/lib/notifications/push-store";

export const runtime = "nodejs";

const log = createServerLogger("NotificationPreferencesApi");

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  try {
    const preferences = await getNotificationPreferences(auth.user.uid);
    return NextResponse.json(
      { preferences },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    log.error("Failed to read notification preferences:", error);
    return NextResponse.json(
      { error: "Notification preferences are unavailable." },
      { status: 500 }
    );
  }
}

/**
 * Replaces the caller's notification policy. The body is normalized rather than
 * strictly validated so an older client cannot lock a user out of changing a
 * setting it does not know about.
 */
export async function PUT(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  try {
    const preferences = await saveNotificationPreferences(
      auth.user.uid,
      await readJsonRecord(request)
    );
    return NextResponse.json(
      { preferences },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    log.error("Failed to save notification preferences:", error);
    return NextResponse.json(
      { error: "Notification preferences could not be saved." },
      { status: 500 }
    );
  }
}

/** A narrow, transactional change from the agent conversation controls. */
export async function PATCH(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const body = await readJsonRecord(request);
    if (typeof body.workAgentEnabled !== "boolean" || Object.keys(body).length !== 1) {
      return NextResponse.json({ error: "Choose whether to enable work notifications." }, { status: 422 });
    }
    const preferences = await updateAgentNotificationPreference(auth.user.uid, body.workAgentEnabled);
    return NextResponse.json({ preferences }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    log.error("Failed to update agent notification preference:", error);
    return NextResponse.json({ error: "Work notification settings could not be saved." }, { status: 500 });
  }
}
