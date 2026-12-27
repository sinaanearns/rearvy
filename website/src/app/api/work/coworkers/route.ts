import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import { BUILT_IN_ABILITY_TEMPLATES } from "@/lib/work/abilities";
import {
  COWORKER_LIMIT,
  CoworkerValidationError,
} from "@/lib/work/coworkers/coworker-model";
import { createCoworker, listCoworkers } from "@/lib/work/coworkers/coworker-store";

export const runtime = "nodejs";

const log = createServerLogger("WorkCoworkersApi");
const PRIVATE = { "Cache-Control": "private, no-store" };

function errorResponse(error: unknown, fallback: string) {
  if (error instanceof CoworkerValidationError || isRequestBodyError(error)) {
    return NextResponse.json(
      { error: error.message },
      {
        status: error instanceof CoworkerValidationError ? error.status : 400,
        headers: PRIVATE,
      }
    );
  }
  log.error(fallback, error);
  return NextResponse.json({ error: fallback }, { status: 500, headers: PRIVATE });
}

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const coworkers = await listCoworkers(adminDb, auth.user.uid, {
      tenantId: auth.user.uid,
    });
    return NextResponse.json(
      {
        coworkers,
        limit: COWORKER_LIMIT,
        // What a worker can be granted, so the editor offers exactly the real set.
        abilities: BUILT_IN_ABILITY_TEMPLATES.map((ability) => ({
          id: ability.id,
          name: ability.name,
          description: ability.description,
          category: ability.category,
          availability: ability.availability ?? "ready",
        })),
      },
      { headers: PRIVATE }
    );
  } catch (error) {
    return errorResponse(error, "Failed to load your roster.");
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const body = await readJsonRecord(request);
    const coworker = await createCoworker(adminDb, auth.user.uid, body, {
      tenantId: auth.user.uid,
    });
    return NextResponse.json({ coworker }, { status: 201, headers: PRIVATE });
  } catch (error) {
    return errorResponse(error, "Failed to add to your roster.");
  }
}
