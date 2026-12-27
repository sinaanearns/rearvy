import { NextResponse } from "next/server";

import { isAgentLimitError } from "./agent-errors";

/**
 * Turns a refused-by-limit error into the response every agent route returns:
 * a stable `code` the client can branch on, the user-presentable message, and,
 * for a monthly allowance, when it comes back. Returns null for any other
 * error so a route can fall through to its own handling.
 */
export function agentLimitResponse(error: unknown, now = Date.now()) {
  if (!isAgentLimitError(error)) return null;

  const headers: Record<string, string> = { "Cache-Control": "private, no-store" };
  if (error.httpStatus === 429 && error.resetsAt) {
    const seconds = Math.ceil((new Date(error.resetsAt).getTime() - now) / 1000);
    if (Number.isFinite(seconds) && seconds > 0) {
      headers["Retry-After"] = String(seconds);
    }
  }
  return NextResponse.json(error.toJSON(), {
    status: error.httpStatus,
    headers,
  });
}
