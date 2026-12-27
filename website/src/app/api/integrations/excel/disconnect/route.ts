import { type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { disconnectAccount } from "@/lib/integrations/disconnect-account";
import { adminDb } from "@/lib/firebase/admin";
import { disconnectExcelWorkbook } from "@/lib/integrations/excel/sync";

export const runtime = "nodejs";

/**
 * Disconnects one Excel account: the one named by `integration_id`, or the
 * default. Other Excel accounts stay connected.
 */
export async function POST(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  return disconnectAccount({
    request,
    userId: user.uid,
    provider: "excel",
    label: "Excel",
    removeAccount: async (integrationId) => {
      await disconnectExcelWorkbook(adminDb, integrationId);
    },
  });
}
