import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("DeveloperModeApi");

/**
 * Legacy developer-mode preference endpoint retained for backwards compatibility.
 * API keys are now managed directly from the Settings > API keys tab.
 */
export async function GET(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  try {
    const doc = await adminDb.collection(COLLECTIONS.PROFILES).doc(user.uid).get();
    return NextResponse.json({ developer_mode: doc.data()?.developer_mode === true });
  } catch (err) {
    log.error("Failed to read developer mode:", err);
    return NextResponse.json({ error: "Failed to read developer mode" }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  try {
    const body = await readJsonRecord(request);
    const enabled = body.developer_mode === true;

    await adminDb
      .collection(COLLECTIONS.PROFILES)
      .doc(user.uid)
      .set(
        { developer_mode: enabled, updated_at: new Date().toISOString() },
        { merge: true }
      );

    return NextResponse.json({ developer_mode: enabled });
  } catch (err) {
    if (isRequestBodyError(err)) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }

    log.error("Failed to update developer mode:", err);
    return NextResponse.json({ error: "Failed to update developer mode" }, { status: 500 });
  }
}
