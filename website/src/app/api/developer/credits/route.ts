import { NextResponse, type NextRequest } from "next/server";

import { getApiCreditBalance } from "@/lib/developer/api-credit-store";
import { API_CREDIT_PRICING } from "@/lib/developer/api-credit-policy";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("DeveloperCreditsApi");

/** Returns the account-owned public API balance shared by every business key. */
export async function GET(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  try {
    const creditBalance = await getApiCreditBalance(user.uid);
    return NextResponse.json(
      {
        credit_balance: creditBalance,
        pricing: API_CREDIT_PRICING,
      },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (cause) {
    log.error("Failed to load the developer API credit balance", cause);
    return NextResponse.json(
      { error: "Failed to load the API credit balance." },
      { status: 500, headers: { "Cache-Control": "private, no-store" } }
    );
  }
}
