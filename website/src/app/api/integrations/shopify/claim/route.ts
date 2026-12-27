import { NextResponse, type NextRequest } from "next/server";
import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { enqueueSyncJob, triggerSyncWorker } from "@/lib/integrations/sync-jobs";
import {
  SHOPIFY_INSTALL_CLAIM_COOKIE,
  isValidShopifyInstallClaim,
} from "@/lib/integrations/shopify/install-claim";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("ShopifyClaim");

class PendingClaimGoneError extends Error {
  constructor() {
    super("The pending Shopify install was claimed by another request.");
    this.name = "PendingClaimGoneError";
  }
}

function optionalString(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

export async function POST(request: NextRequest) {
  try {
    const { user, error: authError } = await requireAuth(request);
    if (authError) return authError;

    const body = await readJsonRecord(request);
    const shopDomain = optionalString(body.shopDomain);
    if (!shopDomain) {
      return NextResponse.json({ error: "Missing shopDomain" }, { status: 400 });
    }

    const pendingId = `pending_${shopDomain}`;
    const pendingRef = adminDb.collection(COLLECTIONS.INTEGRATIONS).doc(pendingId);
    const pendingSnap = await pendingRef.get();

    if (!pendingSnap.exists) {
      // Check if it's already claimed or doesn't exist
      const existing = await adminDb
        .collection(COLLECTIONS.INTEGRATIONS)
        .where("user_id", "==", user.uid)
        .where("sync_cursor.shop_domain", "==", shopDomain)
        .limit(1)
        .get();

      if (!existing.empty) {
        return NextResponse.json({ success: true, message: "Already claimed" });
      }

      return NextResponse.json({ error: "Pending connection not found" }, { status: 404 });
    }

    const data = pendingSnap.data();
    if (!data) return NextResponse.json({ error: "Invalid data" }, { status: 500 });

    // The pending record holds the store's access token. Only the browser that
    // completed the Shopify OAuth flow holds the matching claim token, so a
    // signed-in user who merely knows the shop domain cannot take the store.
    const claimToken = request.cookies.get(SHOPIFY_INSTALL_CLAIM_COOKIE)?.value;
    if (
      !isValidShopifyInstallClaim({
        token: claimToken,
        storedHash: data.claim_token_hash,
        expiresAt: data.claim_expires_at,
      })
    ) {
      log.warn("Rejected Shopify claim without a valid install token", { shopDomain });
      return NextResponse.json(
        {
          error:
            "This store can only be linked from the browser that installed it. Reinstall Rearvy from Shopify and finish signing in to try again.",
        },
        { status: 403 }
      );
    }

    // Create the permanent integration record and drop the pending one
    // together, so two concurrent claims cannot both succeed.
    const {
      claim_token_hash: _claimTokenHash,
      claim_expires_at: _claimExpiresAt,
      ...pendingData
    } = data;
    const newDocRef = adminDb.collection(COLLECTIONS.INTEGRATIONS).doc();
    await adminDb.runTransaction(async (transaction) => {
      const current = await transaction.get(pendingRef);
      if (!current.exists) {
        throw new PendingClaimGoneError();
      }
      transaction.create(newDocRef, {
        ...pendingData,
        user_id: user.uid,
        status: "active",
        updated_at: new Date(),
      });
      transaction.delete(pendingRef);
    });

    // 3. Queue initial sync
    await enqueueSyncJob(adminDb, {
      userId: user.uid,
      integrationId: newDocRef.id,
      provider: "shopify",
    });
    void triggerSyncWorker("shopify");

    log.debug("Store successfully claimed", { shopDomain });

    const response = NextResponse.json({
      success: true,
      integrationId: newDocRef.id
    });
    // The token is single-use; the pending record it matched is gone.
    response.cookies.delete(SHOPIFY_INSTALL_CLAIM_COOKIE);
    return response;
  } catch (error) {
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    if (error instanceof PendingClaimGoneError) {
      return NextResponse.json({ error: "Pending connection not found" }, { status: 404 });
    }

    log.error("Error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
