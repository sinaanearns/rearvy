import { type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { disconnectAccount } from "@/lib/integrations/disconnect-account";

export const runtime = "nodejs";

/**
 * Disconnects one Google Analytics account: the one named by `integration_id`, or the
 * default. Other Google Analytics accounts stay connected.
 */
export async function POST(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  return disconnectAccount({
    request,
    userId: user.uid,
    provider: "google_analytics",
    label: "Google Analytics",
  });
}
