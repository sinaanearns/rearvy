import { type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { deleteWhere, disconnectAccount } from "@/lib/integrations/disconnect-account";

export const runtime = "nodejs";

/**
 * Disconnects one YouTube account: the one named by `integration_id`, or the
 * default. Other YouTube accounts stay connected.
 */
export async function POST(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  return disconnectAccount({
    request,
    userId: user.uid,
    provider: "youtube",
    label: "YouTube",
    clearUserData: async (userId) => {
      await deleteWhere(COLLECTIONS.YOUTUBE_CHANNELS, [["user_id", userId]]);
      await deleteWhere(COLLECTIONS.YOUTUBE_VIDEOS, [["user_id", userId]]);
      await deleteWhere(COLLECTIONS.YOUTUBE_COMMENTS, [["user_id", userId]]);
    },
  });
}
