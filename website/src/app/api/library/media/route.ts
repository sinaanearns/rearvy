import { NextRequest, NextResponse } from "next/server";

import { requireAuth } from "@/lib/firebase/middleware";
import { listLibraryMedia } from "@/lib/library/media";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) {
    return auth.error;
  }

  const params = request.nextUrl.searchParams;
  const rawLimit = Number(params.get("limit") || "200");
  const limit = Number.isFinite(rawLimit)
    ? Math.max(1, Math.min(500, rawLimit))
    : 200;

  const items = await listLibraryMedia({
    userId: auth.user.uid,
    limit,
    // Only an explicit refresh pays for a fresh Firestore scan.
    refresh: params.get("refresh") === "1",
  });

  return NextResponse.json({ items });
}
