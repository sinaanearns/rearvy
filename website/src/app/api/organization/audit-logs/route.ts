import { NextRequest, NextResponse } from "next/server";

import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { requireAuth } from "@/lib/firebase/middleware";

const MAX_LOGS = 500;

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const snapshot = await adminDb
    .collection(COLLECTIONS.AUDIT_LOGS)
    .where("userId", "==", auth.user.uid)
    .orderBy("timestamp", "desc")
    .limit(MAX_LOGS)
    .get();

  return NextResponse.json(
    {
      exported_at: new Date().toISOString(),
      count: snapshot.size,
      events: snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })),
    },
    {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Disposition": `attachment; filename="rearvy-audit-${new Date()
          .toISOString()
          .slice(0, 10)}.json"`,
      },
    }
  );
}
