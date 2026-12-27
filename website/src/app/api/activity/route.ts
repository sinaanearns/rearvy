import { NextResponse, type NextRequest } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { deleteAiActivity, listAiActivity } from "@/lib/activity/ai-activity-store";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";

const log = createServerLogger("ActivityApi");
const NO_STORE = { "Cache-Control": "no-store" };

/** What Rearvy's AI did for the signed-in user, newest first. Optional `q`, `limit`, `before`. */
export async function GET(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  const params = new URL(request.url).searchParams;
  const limit = Number(params.get("limit") ?? 60);
  try {
    const activity = await listAiActivity(adminDb, user.uid, {
      limit: Number.isFinite(limit) ? limit : 60,
      before: params.get("before"),
      query: (params.get("q") ?? "").slice(0, 100),
    });
    return NextResponse.json({ activity }, { headers: NO_STORE });
  } catch (err) {
    log.error("Could not list AI activity", err);
    return NextResponse.json({ error: "Could not load your activity." }, { status: 500, headers: NO_STORE });
  }
}

/** Removes one entry from the user's history. */
export async function DELETE(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) {
    return NextResponse.json({ error: "An activity id is required." }, { status: 400, headers: NO_STORE });
  }
  try {
    const removed = await deleteAiActivity(adminDb, user.uid, id);
    return removed
      ? NextResponse.json({ ok: true }, { headers: NO_STORE })
      : NextResponse.json({ error: "Activity not found." }, { status: 404, headers: NO_STORE });
  } catch (err) {
    log.error("Could not delete AI activity", err);
    return NextResponse.json({ error: "Could not remove that entry." }, { status: 500, headers: NO_STORE });
  }
}
