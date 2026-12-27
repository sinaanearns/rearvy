import { NextResponse, type NextRequest } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { setDefaultAccount } from "@/lib/integrations/accounts";

export const runtime = "nodejs";

/** Makes one connected account the default for its platform. */
export async function POST(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;
  const body = (await request.json().catch(() => null)) as { integration_id?: unknown } | null;
  const integrationId = typeof body?.integration_id === "string" ? body.integration_id : "";
  if (!integrationId) {
    return NextResponse.json({ error: "Choose an account." }, { status: 400 });
  }
  if (!(await setDefaultAccount(adminDb, user.uid, integrationId))) {
    return NextResponse.json({ error: "That account was not found." }, { status: 404 });
  }
  return NextResponse.json({ success: true });
}
