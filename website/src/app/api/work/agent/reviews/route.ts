import { NextRequest, NextResponse } from "next/server";

import { readJsonRecord } from "@/lib/api/request-body";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { normalizeReviewPrefs } from "@/lib/work/agent/agent-review";
import { ensureAgentProfile } from "@/lib/work/agent/agent-profile";
import { parseReviewState } from "@/lib/work/agent/agent-review-runner";

export const runtime = "nodejs";

/** The owner's review settings. Off until they turn it on. */
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  const snapshot = await adminDb.collection(COLLECTIONS.WORK_AGENTS).doc(auth.user.uid).get();
  const state = parseReviewState(snapshot.data()?.reviews);
  return NextResponse.json({ prefs: state.prefs }, { headers: { "Cache-Control": "no-store" } });
}

/**
 * Body: { enabled?, quietStartHour?, quietEndHour?, timezone?, apps? }. Turning
 * reviews on is the owner's explicit opt-in; nothing is read from their apps
 * before that.
 */
export async function PUT(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const body = await readJsonRecord(request);
    // The agent record must exist first: a partial record would be read as invalid.
    await ensureAgentProfile(adminDb, auth.user.uid);
    const reference = adminDb.collection(COLLECTIONS.WORK_AGENTS).doc(auth.user.uid);
    const current = parseReviewState((await reference.get()).data()?.reviews).prefs;
    const prefs = normalizeReviewPrefs({ ...current, ...body, apps: { ...current.apps, ...(typeof body.apps === "object" && body.apps ? body.apps : {}) } });
    await reference.update({
      "reviews.enabled": prefs.enabled,
      "reviews.quietStartHour": prefs.quietStartHour,
      "reviews.quietEndHour": prefs.quietEndHour,
      "reviews.timezone": prefs.timezone,
      "reviews.apps": prefs.apps,
    });
    return NextResponse.json({ prefs });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save your settings.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
