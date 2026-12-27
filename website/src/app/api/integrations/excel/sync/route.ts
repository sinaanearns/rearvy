import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { requestedIntegrationId, resolveAccountDoc } from "@/lib/integrations/accounts";
import { runFullSync } from "@/lib/integrations/excel/sync";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";
const log = createServerLogger("ExcelSyncApi");

export async function POST(request: NextRequest) {
  const { user, error: authError } = await requireAuth(request);
  if (authError) return authError;

  let syncingIntegrationId: string | null = null;
  try {
    // The account the request names, or the platform's default.
    const snapshotDoc = await resolveAccountDoc(adminDb, user.uid, "excel", {
      integrationId: await requestedIntegrationId(request),
      activeOnly: true,
    });

    if (!snapshotDoc) {
      return NextResponse.json({ error: "No active Excel integration found" }, { status: 404 });
    }

    const doc = snapshotDoc;
    syncingIntegrationId = doc.id;
    const result = await runFullSync(adminDb, user.uid, doc.id);

    return NextResponse.json({
      success: true,
      synced: {
        workbooks: 1,
        sheets: result.sheetCount,
        rows: result.rowCount,
        importedRows: result.importedRows,
      },
    });
  } catch (error) {
    log.error("Excel sync error:", error);
    try {
      // Only the account that failed is marked; other Excel accounts are untouched.
      if (syncingIntegrationId) {
        await adminDb
          .collection(COLLECTIONS.INTEGRATIONS)
          .doc(syncingIntegrationId)
          .set({ status: "error", updated_at: new Date().toISOString() }, { merge: true });
      }
    } catch (cleanupError) {
      log.warn("Failed to mark Excel integration sync as errored:", cleanupError);
    }
    return NextResponse.json(
      { error: "Sync failed" },
      { status: 500 }
    );
  }
}
