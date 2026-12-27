import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { LearningError } from "@/lib/learning/consent";
import { addLearningExample, listLearningExamples, type ExampleKind } from "@/lib/learning/examples";
import { createServerLogger } from "@/lib/server-logger";
import { resolveRequestTenant } from "@/lib/tenancy/context";
import { VISIBILITIES, type Visibility } from "@/lib/tenancy/visibility";

export const runtime = "nodejs";

const log = createServerLogger("Api:LearningExamples");
const PRIVATE = { "Cache-Control": "private, no-store" };

function failure(error: unknown) {
  if (error instanceof LearningError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status, headers: PRIVATE });
  if (isRequestBodyError(error)) return NextResponse.json({ error: error.message }, { status: 400, headers: PRIVATE });
  log.error("Learning examples failed:", error);
  return NextResponse.json({ error: "Could not complete that." }, { status: 500, headers: PRIVATE });
}

/** GET /api/learning/examples - The owner sees every approved example; an employee sees their own. */
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const tenant = await resolveRequestTenant(auth.user!);
    return NextResponse.json({ examples: await listLearningExamples(adminDb, tenant) }, { headers: PRIVATE });
  } catch (error) {
    return failure(error);
  }
}

/** POST /api/learning/examples - Approve one question and answer for learning. Needs the company's consent. */
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const body = await readJsonRecord(request);
    const tenant = await resolveRequestTenant(auth.user!);
    const visibility: Visibility | undefined = VISIBILITIES.includes(body.visibility as Visibility) ? (body.visibility as Visibility) : undefined;
    const example = await addLearningExample(adminDb, tenant, {
      kind: body.kind as ExampleKind,
      prompt: typeof body.prompt === "string" ? body.prompt : "",
      response: typeof body.response === "string" ? body.response : "",
      visibility,
      sourceRefs: Array.isArray(body.sourceRefs) ? body.sourceRefs.map(String) : [],
    });
    return NextResponse.json({ example }, { status: 201, headers: PRIVATE });
  } catch (error) {
    return failure(error);
  }
}
