import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { requireBusinessMember } from "@/lib/business-accounts/guard";
import { createFirestoreCaptureStore } from "@/lib/capture/events-store";
import { ingestEvents } from "@/lib/capture/ingest";
import { withCurrentNotice } from "@/lib/capture/policy";
import { adminDb } from "@/lib/firebase/admin";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("CaptureEventsApi");

/**
 * Receives a batch of events from the desktop app, uploaded by the signed-in
 * page on the device's behalf. Body: { events: [...] }. The server re-checks
 * consent and masking, stores what passes, and reports which IDs it took so
 * the device can delete them locally. Rejected events are also reported as
 * done: they will never become acceptable, so the device must not retry them.
 */
export async function POST(request: NextRequest) {
  const auth = await requireBusinessMember(request);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const body = await readJsonRecord(request);
    const result = ingestEvents({
      body: body.events,
      businessId: session.businessId,
      memberId: session.member.id,
      business: withCurrentNotice(session.business.capture),
      person: session.member.capture,
      now: new Date(),
    });
    if (!result.ok) {
      const status = result.reason === "too-many-events" || result.reason === "invalid-body" ? 400 : 403;
      return NextResponse.json({ error: result.reason }, { status });
    }
    await createFirestoreCaptureStore(adminDb).saveEvents(result.accepted);
    return NextResponse.json({
      accepted: result.accepted.length,
      rejected: result.rejected,
      // Every ID in this upload is finished with, whether stored or rejected.
      doneIds: Array.isArray(body.events)
        ? body.events.flatMap((item) => (item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string" ? [(item as { id: string }).id] : []))
        : [],
    });
  } catch (error) {
    if (isRequestBodyError(error)) return NextResponse.json({ error: error.message }, { status: 400 });
    log.error("Capture upload failed:", error);
    return NextResponse.json({ error: "Unable to save the events." }, { status: 500 });
  }
}
