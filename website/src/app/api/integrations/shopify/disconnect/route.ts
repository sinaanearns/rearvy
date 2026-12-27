import { type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { deleteWhere, disconnectAccount } from "@/lib/integrations/disconnect-account";

export const runtime = "nodejs";

/**
 * Disconnects one Shopify account: the one named by `integration_id`, or the
 * default. Other Shopify accounts stay connected.
 */
export async function POST(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  return disconnectAccount({
    request,
    userId: user.uid,
    provider: "shopify",
    label: "Shopify",
    // Shopify data is stored per store, so only this store's data is removed.
    clearAccountData: async (integrationId) => {
      await deleteWhere(COLLECTIONS.PRODUCTS, [["user_id", user.uid], ["integration_id", integrationId]]);
      await deleteWhere(COLLECTIONS.ORDERS, [["user_id", user.uid], ["integration_id", integrationId]]);
      await deleteWhere(COLLECTIONS.BUSINESS_METRICS, [["user_id", user.uid], ["integration_id", integrationId]]);
    },
  });
}
