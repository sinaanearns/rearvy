import { NextResponse, type NextRequest } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { accountRefForConnect } from "@/lib/integrations/accounts";
import { clearOAuthSessionCookies, getOAuthSessionUserId } from "@/lib/integrations/oauth-session";
import { partnerConfig, redeem } from "@/lib/integrations/chat-oauth";
import { encrypt } from "@/lib/utils/encryption";
import { getAppOrigin } from "@/lib/utils/url";
import { enqueueSyncJob, triggerSyncWorker } from "@/lib/integrations/sync-jobs";

export async function GET(request: NextRequest) {
  const prefix = "razorpay_oauth";
  const origin = getAppOrigin(request);
  const finish = (status: string) => {
    const response = NextResponse.redirect(new URL("/integrations?razorpay=" + status, origin));
    clearOAuthSessionCookies(response, prefix);
    return response;
  };
  const uid = getOAuthSessionUserId(request, prefix);
  const state = request.nextUrl.searchParams.get("state");
  const code = request.nextUrl.searchParams.get("code");
  const client = partnerConfig("razorpay", process.env);
  if (!uid || !code || !client || !state || state !== request.cookies.get(prefix + "_state")?.value)
    return finish("error");
  try {
    client.redirect = origin + "/api/integrations/razorpay/callback";
    const grant = await redeem("razorpay", process.env, client, code, "");
    const { ref, isNew, isDefault } = await accountRefForConnect(adminDb, uid, "razorpay", grant.label);
    const { encrypted, iv } = encrypt(JSON.stringify(grant));
    const now = new Date().toISOString();
    await ref.set(
      {
        user_id: uid,
        provider: "razorpay",
        provider_account_id: grant.label,
        provider_account_name: grant.label,
        access_token_enc: encrypted,
        token_iv: iv,
        scopes: ["payments:read"],
        status: "active",
        is_default: isDefault,
        sync_cursor: { credential_mode: "oauth" },
        updated_at: now,
        ...(isNew ? { created_at: now } : {}),
      },
      { merge: true },
    );
    await enqueueSyncJob(adminDb, { userId: uid, integrationId: ref.id, provider: "razorpay" });
    void triggerSyncWorker("razorpay");
    return finish("connected");
  } catch {
    return finish("error");
  }
}
