import { type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { deleteWhere, disconnectAccount } from "@/lib/integrations/disconnect-account";

export const runtime = "nodejs";

/**
 * Disconnects one Facebook account: the one named by `integration_id`, or the
 * default. Other Facebook accounts stay connected.
 */
export async function POST(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  return disconnectAccount({
    request,
    userId: user.uid,
    provider: "facebook",
    label: "Facebook",
    clearUserData: async (userId) => {
      await deleteWhere(COLLECTIONS.FACEBOOK_PAGES, [["user_id", userId]]);
      await deleteWhere(COLLECTIONS.FACEBOOK_POSTS, [["user_id", userId]]);
      await deleteWhere(COLLECTIONS.FACEBOOK_COMMENTS, [["user_id", userId]]);
      await deleteWhere(COLLECTIONS.FACEBOOK_ANALYTICS, [["user_id", userId]]);
    },
  });
}
