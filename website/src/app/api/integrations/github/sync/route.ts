import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { requestedIntegrationId, resolveAccountDoc } from "@/lib/integrations/accounts";
import { decrypt } from "@/lib/utils/encryption";
import { runFullSync } from "@/lib/integrations/github/sync";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("GitHubSyncApi");

export async function POST(request: NextRequest) {
  const { user, error: authError } = await requireAuth(request);
  if (authError) {
    return authError;
  }

  try {
    // The account the request names, or the platform's default.
    const integrationSnapshotDoc = await resolveAccountDoc(adminDb, user.uid, "github", {
      integrationId: await requestedIntegrationId(request),
      activeOnly: false,
    });

    if (!integrationSnapshotDoc) {
      return NextResponse.json(
        { error: "No GitHub integration found" },
        { status: 404 }
      );
    }

    const integration = integrationSnapshotDoc.data();
    if (
      typeof integration.access_token_enc !== "string" ||
      typeof integration.token_iv !== "string"
    ) {
      return NextResponse.json(
        { error: "GitHub integration needs to be reconnected" },
        { status: 409 }
      );
    }

    const accessToken = decrypt(integration.access_token_enc, integration.token_iv);

    const synced = await runFullSync(
      adminDb,
      user.uid,
      integrationSnapshotDoc.id,
      { accessToken }
    );

    return NextResponse.json({ success: true, synced });
  } catch (error) {
    log.error("GitHub sync error:", error);
    return NextResponse.json(
      { error: "Sync failed" },
      { status: 500 }
    );
  }
}
