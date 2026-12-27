import { type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { deleteWhere, disconnectAccount } from "@/lib/integrations/disconnect-account";

export const runtime = "nodejs";

/**
 * Disconnects one Gmail account: the one named by `integration_id`, or the
 * default. Other Gmail accounts stay connected.
 */
export async function POST(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  return disconnectAccount({
    request,
    userId: user.uid,
    provider: "gmail",
    label: "Gmail",
    clearUserData: async (userId) => {
      await deleteWhere(COLLECTIONS.GMAIL_THREADS, [["user_id", userId]]);
      await deleteWhere(COLLECTIONS.GMAIL_MESSAGES, [["user_id", userId]]);
    },
  });
}
