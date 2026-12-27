import { NextRequest, NextResponse } from "next/server";

import { requireAuth } from "@/lib/firebase/middleware";
import { readDesktopFrame } from "@/lib/work/agent/computer/desktop/desktop-frame-store";

export const runtime = "nodejs";

const PRIVATE = { "Cache-Control": "private, no-store" };

/**
 * The latest screen of the owner's cloud desktop. `since` is the `at` the panel
 * already shows; when nothing newer exists only `{ changed: false }` comes back,
 * so polling costs almost nothing while the worker is idle.
 */
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  const frame = readDesktopFrame(auth.user.uid);
  if (!frame) return NextResponse.json({ frame: null }, { headers: PRIVATE });
  const since = Number(request.nextUrl.searchParams.get("since"));
  if (Number.isFinite(since) && since === frame.at) {
    return NextResponse.json({ changed: false, at: frame.at }, { headers: PRIVATE });
  }
  return NextResponse.json({ changed: true, frame }, { headers: PRIVATE });
}
