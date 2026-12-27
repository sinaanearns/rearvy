import { NextRequest, NextResponse } from "next/server";

import { requireBusinessMember } from "@/lib/business-accounts/guard";
import { adminDb } from "@/lib/firebase/admin";
import { createFirestoreCallStore } from "@/lib/phone/call-firestore-store";
import { TRANSCRIPT_RETENTION_DAYS } from "@/lib/phone/call-flow";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("PhoneHistoryApi");

/**
 * The business's recent calls with what was said, so the owner can see what
 * their assistant told people. Owner only. Transcripts are personal
 * conversation, so they are deleted after a week.
 */
export async function GET(request: NextRequest) {
  const auth = await requireBusinessMember(request, { role: "owner" });
  if (auth.error) return auth.error;
  try {
    const calls = await createFirestoreCallStore(adminDb).listRecent(auth.session.businessId, 30);
    return NextResponse.json(
      {
        retentionDays: TRANSCRIPT_RETENTION_DAYS,
        calls: calls
          // A call that never started has nothing to show.
          .filter((call) => call.turns.length > 0)
          .map((call) => ({
            id: call.id,
            direction: call.direction,
            counterpart: call.counterpart,
            objective: call.objective,
            startedAt: call.startedAt,
            status: call.status,
            endReason: call.endReason,
            needsCallback: call.needsCallback,
            optedOut: call.optedOut,
            turns: call.turns,
          })),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    log.error("Loading call history failed:", error);
    return NextResponse.json({ error: "Unable to load recent calls." }, { status: 500 });
  }
}
