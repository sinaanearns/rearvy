import { NextRequest, NextResponse } from "next/server";

import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import { listOwnerQuestions } from "@/lib/work/owner-questions/owner-question-store";

export const runtime = "nodejs";

const log = createServerLogger("WorkOwnerQuestionsApi");
const PRIVATE = { "Cache-Control": "private, no-store" };

/** The questions your workers have put to you and you have not answered yet. */
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const coworkerId = request.nextUrl.searchParams.get("coworkerId");
    const questions = await listOwnerQuestions(adminDb, auth.user.uid, {
      status: "open",
      coworkerId: coworkerId ?? undefined,
      limit: 50,
    });
    return NextResponse.json({ questions }, { headers: PRIVATE });
  } catch (error) {
    log.error("Failed to list questions:", error);
    return NextResponse.json({ error: "Could not load your questions." }, { status: 500, headers: PRIVATE });
  }
}
