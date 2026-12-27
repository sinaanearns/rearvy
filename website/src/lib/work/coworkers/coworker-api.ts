import { NextResponse } from "next/server";
import { isRequestBodyError } from "@/lib/api/request-body";
import { createServerLogger } from "@/lib/server-logger";
import { agentLimitResponse } from "../agent/agent-http";
import { WorkMissionValidationError } from "../missions";
import { CoworkerValidationError } from "./coworker-model";

export const COWORKER_PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };
const log = createServerLogger("CoworkerEcosystemApi");
export function coworkerApiError(error: unknown, fallback: string) {
  const limited = agentLimitResponse(error);
  if (limited) return limited;
  if (error instanceof CoworkerValidationError || error instanceof WorkMissionValidationError || isRequestBodyError(error)) {
    return NextResponse.json({ error: error.message }, { status: error instanceof CoworkerValidationError ? error.status : error instanceof WorkMissionValidationError ? 422 : 400, headers: COWORKER_PRIVATE_HEADERS });
  }
  log.error(fallback, error);
  return NextResponse.json({ error: fallback }, { status: 500, headers: COWORKER_PRIVATE_HEADERS });
}
