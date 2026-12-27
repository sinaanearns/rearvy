import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import { CoworkerValidationError } from "@/lib/work/coworkers/coworker-model";
import {
  deleteCoworker,
  duplicateCoworker,
  getCoworker,
  setCoworkerFlag,
  updateCoworker,
  type CoworkerFlag,
} from "@/lib/work/coworkers/coworker-store";

export const runtime = "nodejs";

const log = createServerLogger("WorkCoworkerApi");
const PRIVATE = { "Cache-Control": "private, no-store" };
const FLAGS = new Set<CoworkerFlag>(["pin", "unpin", "hide", "unhide"]);

type Context = { params: Promise<{ id: string }> };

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

export async function GET(request: NextRequest, { params }: Context) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const { id } = await params;
    const coworker = await getCoworker(adminDb, auth.user.uid, id);
    if (!coworker) {
      return NextResponse.json({ error: "Not found." }, { status: 404, headers: PRIVATE });
    }
    return NextResponse.json({ coworker }, { headers: PRIVATE });
  } catch (error) {
    return errorResponse(error, "Failed to load it.");
  }
}

/**
 * Edits fields (with `expectedVersion`) or applies one personal action:
 * `{ action: "pin" | "unpin" | "hide" | "unhide" | "duplicate" }`.
 */
export async function PATCH(request: NextRequest, { params }: Context) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const [{ id }, body] = await Promise.all([params, readJsonRecord(request)]);
    const userId = auth.user.uid;

    if (body.action !== undefined) {
      if (body.action === "duplicate") {
        const coworker = await duplicateCoworker(adminDb, userId, id);
        return NextResponse.json({ coworker }, { status: 201, headers: PRIVATE });
      }
      if (typeof body.action === "string" && FLAGS.has(body.action as CoworkerFlag)) {
        const coworker = await setCoworkerFlag(adminDb, userId, id, body.action as CoworkerFlag);
        return NextResponse.json({ coworker }, { headers: PRIVATE });
      }
      throw new CoworkerValidationError("Unknown action.");
    }

    const { expectedVersion, ...patch } = body;
    const coworker = await updateCoworker(adminDb, userId, id, { expectedVersion, patch });
    return NextResponse.json({ coworker }, { headers: PRIVATE });
  } catch (error) {
    return errorResponse(error, "Failed to update it.");
  }
}

export async function DELETE(request: NextRequest, { params }: Context) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const { id } = await params;
    await deleteCoworker(adminDb, auth.user.uid, id);
    return NextResponse.json({ ok: true }, { headers: PRIVATE });
  } catch (error) {
    return errorResponse(error, "Failed to delete it.");
  }
}
