import type { NextRequest } from "next/server";

import { requireRearvyApiKey } from "@/lib/developer/api-auth";
import {
  apiCreditBalanceHeaders,
  getApiCreditBalance,
} from "@/lib/developer/api-credit-store";
import { API_CREDIT_PRICING } from "@/lib/developer/api-credit-policy";
import { publicApiJson } from "@/lib/developer/public-api-response";
import { CONTACT_EMAIL } from "@/lib/utils/constants";

export const dynamic = "force-dynamic";

/**
 * A compact balance endpoint for apps that use a Rearvy API key. The balance
 * is account-owned, so every active key for the business receives the same
 * current amount and warning status.
 */
export async function GET(request: NextRequest) {
  const auth = await requireRearvyApiKey(request, { rateLimitBucket: "read" });
  if (auth.error) return auth.error;

  const creditBalance = await getApiCreditBalance(auth.apiKey.userId);
  return publicApiJson(
    {
      object: "credit_balance",
      credit_balance: creditBalance,
      pricing: API_CREDIT_PRICING,
      top_up_contact: CONTACT_EMAIL,
    },
    {
      rateLimit: auth.rateLimit,
      requestId: auth.requestId,
      headers: apiCreditBalanceHeaders(creditBalance),
    }
  );
}
