import { type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { deleteWhere, disconnectAccount } from "@/lib/integrations/disconnect-account";

export const runtime = "nodejs";

/**
 * Disconnects one Google Drive account: the one named by `integration_id`, or the
 * default. Other Google Drive accounts stay connected.
 */
export async function POST(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  return disconnectAccount({
    request,
    userId: user.uid,
    provider: "google_drive",
    label: "Google Drive",
    clearUserData: async (userId) => {
      await deleteWhere(COLLECTIONS.GOOGLE_DRIVE_FILES, [["user_id", userId]]);
    },
  });
}
