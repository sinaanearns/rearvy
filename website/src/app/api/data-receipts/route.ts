import { NextRequest, NextResponse } from "next/server";

import { listReceipts } from "@/lib/data-lifecycle/receipts";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import { resolveRequestTenant } from "@/lib/tenancy/context";

export const runtime = "nodejs";

const log = createServerLogger("Api:DataReceipts");
const PRIVATE = { "Cache-Control": "private, no-store" };

/** GET /api/data-receipts - What was deleted or replaced, by whom and when. Owners only; no content is ever kept. */
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const tenant = await resolveRequestTenant(auth.user!);
    if (tenant.role !== "owner") return NextResponse.json({ error: "Only the business owner can see this." }, { status: 403, headers: PRIVATE });
    const limit = Number(request.nextUrl.searchParams.get("limit") ?? "50");
    const receipts = await listReceipts(adminDb, tenant.tenantId, Number.isFinite(limit) ? limit : 50);
    return NextResponse.json({ receipts }, { headers: PRIVATE });
  } catch (error) {
    log.error("Failed to list receipts:", error);
    return NextResponse.json({ error: "Could not load receipts." }, { status: 500, headers: PRIVATE });
  }
}
