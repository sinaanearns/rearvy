import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { effectiveBusinessUsd } from "@/lib/business-accounts/caps";
import { requireBusinessMember } from "@/lib/business-accounts/guard";
import { BusinessIdentityError } from "@/lib/business-accounts/ids";
import { businessAccountsFor } from "@/lib/business-accounts/runtime";
import { BusinessAccountsError } from "@/lib/business-accounts/service";
import { createSpendGuard } from "@/lib/business-accounts/usage";
import { createFirestoreUsageStore } from "@/lib/business-accounts/usage-firestore-store";
import { adminDb } from "@/lib/firebase/admin";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("BusinessCapsApi");

/** The owner's caps, the platform ceiling they cannot exceed, and the cap in force. */
export async function GET(request: NextRequest) {
  const auth = await requireBusinessMember(request, { role: "owner" });
  if (auth.error) return auth.error;
  const { business } = auth.session;
  const caps = business.caps ?? { monthlyUsd: null, resources: {} };
  try {
    const usage = await createSpendGuard({ store: createFirestoreUsageStore(adminDb) }).usageThisMonth(business.id);
    return NextResponse.json(
      {
        caps,
        ceilingUsd: business.platformCeilingUsdMonthly,
        effectiveUsd: effectiveBusinessUsd(caps, business.platformCeilingUsdMonthly),
        // What has been spent this month, so the owner can see how close they are.
        usage: usage.business,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    log.error("Reading usage failed:", error);
    return NextResponse.json({ error: "Unable to load spending." }, { status: 500 });
  }
}

/** Owner: saves the business caps. Body: { monthlyUsd, resources }. */
export async function PUT(request: NextRequest) {
  const auth = await requireBusinessMember(request, { role: "owner" });
  if (auth.error) return auth.error;
  try {
    const body = await readJsonRecord(request);
    const caps = await businessAccountsFor(auth.session.member.id).setBusinessCaps(auth.session.businessId, body);
    return NextResponse.json({
      caps,
      ceilingUsd: auth.session.business.platformCeilingUsdMonthly,
      effectiveUsd: effectiveBusinessUsd(caps, auth.session.business.platformCeilingUsdMonthly),
    });
  } catch (error) {
    if (isRequestBodyError(error)) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof BusinessIdentityError) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof BusinessAccountsError) return NextResponse.json({ error: error.message }, { status: error.status });
    log.error("Setting caps failed:", error);
    return NextResponse.json({ error: "Unable to save the caps." }, { status: 500 });
  }
}
