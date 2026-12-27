import { NextRequest, NextResponse } from "next/server";

import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import { ApiKeyVaultError, deleteApiKey } from "@/lib/work/api-keys/api-key-vault";

export const runtime = "nodejs";

const log = createServerLogger("WorkApiKeyApi");
const PRIVATE = { "Cache-Control": "private, no-store" };

type Context = { params: Promise<{ id: string }> };

/** Delete a saved API key. */
export async function DELETE(request: NextRequest, { params }: Context) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const { id } = await params;
    await deleteApiKey(adminDb, auth.user.uid, id);
    return NextResponse.json({ ok: true }, { headers: PRIVATE });
  } catch (error) {
    if (error instanceof ApiKeyVaultError) {
      return NextResponse.json({ error: error.message }, { status: error.status, headers: PRIVATE });
    }
    log.error("Failed to delete API key:", error);
    return NextResponse.json({ error: "Could not delete that API key." }, { status: 500, headers: PRIVATE });
  }
}
