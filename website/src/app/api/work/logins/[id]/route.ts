import { NextRequest, NextResponse } from "next/server";

import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import { deleteLogin, LoginVaultError } from "@/lib/work/logins/login-vault";

export const runtime = "nodejs";

const log = createServerLogger("WorkLoginApi");
const PRIVATE = { "Cache-Control": "private, no-store" };

type Context = { params: Promise<{ id: string }> };

/** Forget a saved login. */
export async function DELETE(request: NextRequest, { params }: Context) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const { id } = await params;
    await deleteLogin(adminDb, auth.user.uid, id);
    return NextResponse.json({ ok: true }, { headers: PRIVATE });
  } catch (error) {
    if (error instanceof LoginVaultError) {
      return NextResponse.json({ error: error.message }, { status: error.status, headers: PRIVATE });
    }
    log.error("Failed to delete login:", error);
    return NextResponse.json({ error: "Could not delete that login." }, { status: 500, headers: PRIVATE });
  }
}
