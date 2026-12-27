import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { AsyncReadCache } from "@/lib/async-read-cache";
import { createServerLogger } from "@/lib/server-logger";
import { listCalendarEvents } from "@/lib/integrations/google-calendar/client";
import { runIslandAction, type IslandActionRequest } from "@/lib/assistant-island/actions";
import { buildIslandSnapshot, type CalendarEventLite, type IslandSnapshot } from "@/lib/assistant-island/snapshot";

export const runtime = "nodejs";

const log = createServerLogger("AssistantIslandApi");
const PRIVATE = { "Cache-Control": "private, no-store" };
/**
 * The island polls about once a minute, so the cache must outlive one poll
 * interval or it never saves a read. Dismiss/later/start clear it at once.
 */
const snapshotCache = new AsyncReadCache<IslandSnapshot>(75_000, 200);

async function loadCalendarEvents(userId: string, from: number, to: number): Promise<CalendarEventLite[]> {
  // Only an explicitly connected calendar is read; the Gmail grant is not reused for this.
  const response = (await listCalendarEvents({
    userId,
    timeMin: new Date(from).toISOString(),
    timeMax: new Date(to).toISOString(),
    maxResults: 5,
    requireCalendarIntegration: true,
  })) as { items?: Array<Record<string, any>> };
  const events: CalendarEventLite[] = [];
  for (const item of response.items ?? []) {
    const startsAt = Date.parse(item?.start?.dateTime ?? "");
    if (!Number.isFinite(startsAt) || item?.status === "cancelled" || typeof item?.id !== "string") continue;
    events.push({
      id: item.id,
      title: typeof item.summary === "string" ? item.summary : "Meeting",
      startsAt,
      link: typeof item.htmlLink === "string" ? item.htmlLink : null,
    });
  }
  return events;
}

/** The signed-in user's cloud-backed island activities. */
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  const userId = auth.user.uid;
  try {
    const snapshot = await snapshotCache.get(userId, () =>
      buildIslandSnapshot({
        db: adminDb,
        userId,
        now: Date.now(),
        loadCalendarEvents: ({ from, to }) => loadCalendarEvents(userId, from, to),
        warn: (message, error) => log.warn(message, error),
      })
    );
    return NextResponse.json(snapshot, { headers: PRIVATE });
  } catch (error) {
    log.error("Failed to build the island snapshot:", error);
    return NextResponse.json({ error: "Activity could not be loaded." }, { status: 500, headers: PRIVATE });
  }
}

const ACTIONS = new Set(["dismiss", "later", "start", "open-evidence"]);

/** Dismiss, postpone, start or open the evidence of a suggestion. */
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  const userId = auth.user.uid;
  try {
    const body = await readJsonRecord(request);
    const action = typeof body.action === "string" ? body.action : "";
    const activityId = typeof body.activityId === "string" ? body.activityId.slice(0, 200) : "";
    if (!ACTIONS.has(action) || !activityId) {
      return NextResponse.json({ error: "Unsupported action." }, { status: 400, headers: PRIVATE });
    }
    const input: IslandActionRequest = {
      action: action as IslandActionRequest["action"],
      activityId,
      evidenceId: typeof body.evidenceId === "string" ? body.evidenceId.slice(0, 160) : undefined,
    };
    const result = await runIslandAction(adminDb, userId, input, Date.now());
    if (result.ok && action !== "open-evidence") snapshotCache.invalidate(userId);
    if (!result.ok) {
      return NextResponse.json({ ok: false, reason: result.reason, error: result.message }, { status: result.status, headers: PRIVATE });
    }
    return NextResponse.json(result, { headers: PRIVATE });
  } catch (error) {
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error.message }, { status: 400, headers: PRIVATE });
    }
    log.error("Island action failed:", error);
    return NextResponse.json({ error: "That action could not be completed." }, { status: 500, headers: PRIVATE });
  }
}
