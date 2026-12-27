import { NextResponse, type NextRequest } from "next/server";

import { createSubscriptionEntitlement } from "@/lib/billing/subscription-entitlement";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("BillingEntitlementApi");
const PRIVATE_NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
};

export async function GET(request: NextRequest) {
  const { user, error: authError } = await requireAuth(request);
  if (authError) {
    return authError;
  }

  try {
    const profile = await adminDb
      .collection(COLLECTIONS.PROFILES)
      .doc(user.uid)
      .get();
    const entitlement = createSubscriptionEntitlement(profile.data()?.plan);

    return NextResponse.json(entitlement, {
      headers: PRIVATE_NO_STORE_HEADERS,
    });
  } catch (error) {
    log.error("Failed to read subscription entitlement:", error);
    return NextResponse.json(
      { error: "Subscription verification is temporarily unavailable." },
      {
        status: 503,
        headers: PRIVATE_NO_STORE_HEADERS,
      }
    );
  }
}
