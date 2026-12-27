import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { LearningError, getLearningConsent, setLearningConsent } from "@/lib/learning/consent";
import { createServerLogger } from "@/lib/server-logger";
import { resolveRequestTenant } from "@/lib/tenancy/context";

export const runtime = "nodejs";

const log = createServerLogger("Api:LearningConsent");
const PRIVATE = { "Cache-Control": "private, no-store" };

function failure(error: unknown) {
  if (error instanceof LearningError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status, headers: PRIVATE });
  if (isRequestBodyError(error)) return NextResponse.json({ error: error.message }, { status: 400, headers: PRIVATE });
  log.error("Learning consent failed:", error);
  return NextResponse.json({ error: "Could not complete that." }, { status: 500, headers: PRIVATE });
}

/** GET /api/learning/consent - Is learning switched on for this company? Off by default. */
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const tenant = await resolveRequestTenant(auth.user!);
    return NextResponse.json({ consent: await getLearningConsent(adminDb, tenant.tenantId), canChange: tenant.role === "owner" }, { headers: PRIVATE });
  } catch (error) {
    return failure(error);
  }
}

/** PUT /api/learning/consent { enabled } - Owner only. Switching OFF deletes every approved example. */
export async function PUT(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const body = await readJsonRecord(request);
    if (typeof body.enabled !== "boolean") return NextResponse.json({ error: "Send enabled: true or false." }, { status: 400, headers: PRIVATE });
    const tenant = await resolveRequestTenant(auth.user!);
    const result = await setLearningConsent(adminDb, tenant, body.enabled);
    return NextResponse.json(result, { headers: PRIVATE });
  } catch (error) {
    return failure(error);
  }
}
