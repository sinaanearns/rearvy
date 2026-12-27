import { type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { disconnectAccount } from "@/lib/integrations/disconnect-account";

export const runtime = "nodejs";

/**
 * Disconnects one Google Calendar account: the one named by `integration_id`, or the
 * default. Other Google Calendar accounts stay connected.
 * Calendar events already copied into Rearvy are kept.
 */
export async function POST(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  return disconnectAccount({
    request,
    userId: user.uid,
    provider: "google_calendar",
    label: "Google Calendar",
    idempotent: true,
  });
}
