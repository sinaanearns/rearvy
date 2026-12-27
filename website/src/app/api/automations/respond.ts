import { NextResponse } from "next/server";

import { FlowError, FlowValidationError } from "@/lib/flows/types";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("AutomationsApi");

/** Maps automation-engine errors to owner-readable JSON; anything else is a 500. */
export function automationErrorResponse(error: unknown, fallback: string) {
  if (error instanceof FlowValidationError) {
    return NextResponse.json({ error: error.message, issues: error.issues }, { status: 400 });
  }
  if (error instanceof FlowError) {
    return NextResponse.json({ error: error.message }, { status: error.code === "limit" ? 409 : 400 });
  }
  log.error(fallback, error);
  return NextResponse.json({ error: fallback }, { status: 500 });
}
