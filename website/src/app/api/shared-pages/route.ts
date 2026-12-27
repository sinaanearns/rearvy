import { NextRequest, NextResponse } from "next/server";

import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import { listSharedPages } from "@/lib/shared-pages/shared-page-store";

export const runtime = "nodejs";

const log = createServerLogger("SharedPagesApi");
const PRIVATE = { "Cache-Control": "private, no-store" };

/** The pages your workers have built for you, newest first. */
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    return NextResponse.json({ pages: await listSharedPages(adminDb, auth.user.uid) }, { headers: PRIVATE });
  } catch (error) {
    log.error("Failed to list shared pages:", error);
    return NextResponse.json({ error: "Could not load your pages." }, { status: 500, headers: PRIVATE });
  }
}
