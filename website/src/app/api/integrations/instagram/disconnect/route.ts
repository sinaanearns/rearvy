import { type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { deleteWhere, disconnectAccount } from "@/lib/integrations/disconnect-account";

export const runtime = "nodejs";

/**
 * Disconnects one Instagram account: the one named by `integration_id`, or the
 * default. Other Instagram accounts stay connected.
 */
export async function POST(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  return disconnectAccount({
    request,
    userId: user.uid,
    provider: "instagram",
    label: "Instagram",
    clearUserData: async (userId) => {
      await deleteWhere(COLLECTIONS.INSTAGRAM_ACCOUNTS, [["user_id", userId]]);
      await deleteWhere(COLLECTIONS.INSTAGRAM_POSTS, [["user_id", userId]]);
      await deleteWhere(COLLECTIONS.INSTAGRAM_COMMENTS, [["user_id", userId]]);
      await deleteWhere(COLLECTIONS.INSTAGRAM_ANALYTICS, [["user_id", userId]]);
    },
  });
}
