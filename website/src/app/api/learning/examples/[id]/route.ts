import { NextRequest, NextResponse } from "next/server";

import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { LearningError } from "@/lib/learning/consent";
import { deleteLearningExample } from "@/lib/learning/examples";
import { createServerLogger } from "@/lib/server-logger";
import { resolveRequestTenant } from "@/lib/tenancy/context";

export const runtime = "nodejs";

const log = createServerLogger("Api:LearningExample");
const PRIVATE = { "Cache-Control": "private, no-store" };

/** DELETE /api/learning/examples/:id - Remove an approved example. The author or the owner; returns a receipt. */
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const { id } = await params;
    const tenant = await resolveRequestTenant(auth.user!);
    const receipt = await deleteLearningExample(adminDb, tenant, id);
    return NextResponse.json({ ok: true, deleted: true, receipt: { code: receipt.code, at: receipt.at } }, { headers: PRIVATE });
  } catch (error) {
    if (error instanceof LearningError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status, headers: PRIVATE });
    log.error("Could not delete the example:", error);
    return NextResponse.json({ error: "Could not delete it." }, { status: 500, headers: PRIVATE });
  }
}
