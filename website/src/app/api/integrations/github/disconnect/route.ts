import { type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { deleteWhere, disconnectAccount } from "@/lib/integrations/disconnect-account";

export const runtime = "nodejs";

/**
 * Disconnects one GitHub account: the one named by `integration_id`, or the
 * default. Other GitHub accounts stay connected.
 */
export async function POST(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  return disconnectAccount({
    request,
    userId: user.uid,
    provider: "github",
    label: "GitHub",
    clearUserData: async (userId) => {
      await deleteWhere(COLLECTIONS.GITHUB_REPOS, [["user_id", userId]]);
      await deleteWhere(COLLECTIONS.GITHUB_ISSUES, [["user_id", userId]]);
      await deleteWhere(COLLECTIONS.GITHUB_PULL_REQUESTS, [["user_id", userId]]);
    },
  });
}
