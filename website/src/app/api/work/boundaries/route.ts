import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import {
  BOUNDARY_PRESETS,
  BOUNDARY_RULE_LIMIT,
  BoundaryValidationError,
} from "@/lib/work/boundaries/boundary-rules";
import { getBoundaries, saveBoundaries } from "@/lib/work/boundaries/boundary-store";

export const runtime = "nodejs";

const log = createServerLogger("WorkBoundariesApi");
const PRIVATE = { "Cache-Control": "private, no-store" };

function errorResponse(error: unknown, fallback: string) {
  if (error instanceof BoundaryValidationError || isRequestBodyError(error)) {
    return NextResponse.json(
      { error: error.message },
      {
        status: error instanceof BoundaryValidationError ? error.status : 400,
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
    const document = await getBoundaries(adminDb, auth.user.uid);
    return NextResponse.json(
      {
        version: document.version,
        rules: document.rules,
        limit: BOUNDARY_RULE_LIMIT,
        presets: BOUNDARY_PRESETS.map(({ id, label, description, rule }) => ({
          id,
          label,
          description,
          rule,
        })),
      },
      { headers: PRIVATE }
    );
  } catch (error) {
    return errorResponse(error, "Failed to load your boundaries.");
  }
}

/** Replaces the whole rule set. Send the `version` you loaded as `expectedVersion`. */
export async function PUT(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const body = await readJsonRecord(request);
    const saved = await saveBoundaries(adminDb, auth.user.uid, {
      rules: body.rules,
      expectedVersion: body.expectedVersion,
    });
    return NextResponse.json(
      { version: saved.version, rules: saved.rules },
      { headers: PRIVATE }
    );
  } catch (error) {
    return errorResponse(error, "Failed to save your boundaries.");
  }
}
