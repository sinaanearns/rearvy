import { randomBytes } from "node:crypto";
import { partnerConfig, authorization } from "@/lib/integrations/chat-oauth";
import { setOAuthSessionCookies } from "@/lib/integrations/oauth-session";
import { getAppOrigin } from "@/lib/utils/url";
import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import {
  buildRazorpayEnvIntegrationData,
  isRazorpayCollectionsConfigured,
} from "@/lib/integrations/razorpay/sync";
import { enqueueSyncJob, triggerSyncWorker } from "@/lib/integrations/sync-jobs";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";

const log = createServerLogger("RazorpayConnectApi");

export async function GET(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;
  const client = partnerConfig("razorpay", process.env);
  if (!client) return NextResponse.json({ error: "Razorpay OAuth is not configured." }, { status: 503 });
  const state = randomBytes(24).toString("hex");
  client.redirect = getAppOrigin(request) + "/api/integrations/razorpay/callback";
  const response = NextResponse.json({ url: authorization("razorpay", client, state, "") });
  setOAuthSessionCookies(response, "razorpay_oauth", state, user.uid);
  return response;
}

export async function POST(request: NextRequest) {
  const { user, error: authError } = await requireAuth(request);
  if (authError) return authError;

  if (!isRazorpayCollectionsConfigured()) {
    return NextResponse.json(
      {
        error: "Razorpay collections are not configured. Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET first.",
      },
      { status: 503 },
    );
  }

  try {
    const integrationData = buildRazorpayEnvIntegrationData(user.uid);
    const existingSnapshot = await adminDb
      .collection(COLLECTIONS.INTEGRATIONS)
      .where("user_id", "==", user.uid)
      .where("provider", "==", "razorpay")
      .where("provider_account_id", "==", "env")
      .limit(1)
      .get();

    let integrationId: string;
    if (!existingSnapshot.empty) {
      const existingDoc = existingSnapshot.docs[0];
      await existingDoc.ref.set(integrationData, { merge: true });
      integrationId = existingDoc.id;
    } else {
      const integrationRef = await adminDb.collection(COLLECTIONS.INTEGRATIONS).add({
        ...integrationData,
        created_at: new Date().toISOString(),
      });
      integrationId = integrationRef.id;
    }

    await enqueueSyncJob(adminDb, {
      userId: user.uid,
      integrationId,
      provider: "razorpay",
    });
    void triggerSyncWorker("razorpay");

    return NextResponse.json({
      success: true,
      integrationId,
      message: "Razorpay connected successfully. Data sync is starting now.",
    });
  } catch (error) {
    log.error("Razorpay connect error:", error);
    return NextResponse.json(
      {
        error: "Failed to connect Razorpay.",
      },
      { status: 500 },
    );
  }
}
