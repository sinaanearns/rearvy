import { NextRequest, NextResponse } from "next/server";

import { requireBusinessMember } from "@/lib/business-accounts/guard";
import { createFirestoreCaptureStore } from "@/lib/capture/events-store";
import { eventsInDeleteWindow, parseDeleteWindow } from "@/lib/capture/retention";
import { adminDb } from "@/lib/firebase/admin";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("CaptureMineApi");

/**
 * What has been recorded about the signed-in person and not yet turned into
 * learning: the masked app and file activity waiting on the server. Their own
 * data, so they can see it and delete it. Nobody else, including the owner, can
 * read it (the owner sees the playbooks, never the raw activity).
 */
export async function GET(request: NextRequest) {
  const auth = await requireBusinessMember(request);
  if (auth.error) return auth.error;
  try {
    const events = await createFirestoreCaptureStore(adminDb).listEvents(auth.session.member.id, 200);
    return NextResponse.json(
      {
        count: events.length,
        events: events
          .sort((a, b) => Date.parse(b.capturedAt) - Date.parse(a.capturedAt))
          .map((event) =>
            event.kind === "app_focus"
              ? { id: event.id, kind: event.kind, at: event.capturedAt, what: event.app, detail: event.title, minutes: Math.round(event.durationMs / 6_000) / 10 }
              : { id: event.id, kind: event.kind, at: event.capturedAt, what: "file", detail: event.path, minutes: null }
          ),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    log.error("Reading a person's captured activity failed:", error);
    return NextResponse.json({ error: "Unable to load your activity." }, { status: 500 });
  }
}

/**
 * Deletes what was recorded about the signed-in person that is waiting on the
 * server: everything by default, or only the last hour or day with
 * `?window=hour|day`. Their right, with no approval.
 */
export async function DELETE(request: NextRequest) {
  const auth = await requireBusinessMember(request);
  if (auth.error) return auth.error;
  try {
    const store = createFirestoreCaptureStore(adminDb);
    const rawWindow = request.nextUrl.searchParams.get("window");
    const window = rawWindow === null ? "all" : parseDeleteWindow(rawWindow);
    if (!window) return NextResponse.json({ error: "window must be hour, day or all." }, { status: 400 });

    let removed = 0;
    if (window !== "all") {
      // Bounded read: a person's waiting events are deleted within 3 days, so this covers the window.
      const events = await store.listEvents(auth.session.member.id, 2000);
      const ids = eventsInDeleteWindow({ events, window, now: new Date() });
      await store.deleteEvents(auth.session.member.id, ids);
      return NextResponse.json({ removed: ids.length });
    }
    // Bounded rounds so one request never runs away.
    for (let round = 0; round < 10; round += 1) {
      const events = await store.listEvents(auth.session.member.id, 500);
      if (events.length === 0) break;
      await store.deleteEvents(auth.session.member.id, events.map((event) => event.id));
      removed += events.length;
    }
    return NextResponse.json({ removed });
  } catch (error) {
    log.error("Deleting a person's captured activity failed:", error);
    return NextResponse.json({ error: "Unable to delete your activity." }, { status: 500 });
  }
}
