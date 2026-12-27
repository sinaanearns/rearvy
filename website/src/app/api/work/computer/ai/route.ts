import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { FreeAllowanceExhaustedError } from "@/lib/chat/free-cloud-gate";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import { agentLimitResponse } from "@/lib/work/agent/agent-http";
import { runDesktopAiCommand } from "@/lib/work/agent/computer/desktop/desktop-ai";

export const runtime = "nodejs";
// A few page steps, each a round trip to the desktop, before the AI reports.
export const maxDuration = 120;

const log = createServerLogger("WorkComputerAiApi");
const PRIVATE = { "Cache-Control": "private, no-store" };

/** The owner tells the Agent computer what to do in its browser; a separate AI works the page by DOM. */
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const body = await readJsonRecord(request);
    if (typeof body.instruction !== "string" || !body.instruction.trim()) {
      return NextResponse.json({ error: "Tell the computer what to do." }, { status: 400, headers: PRIVATE });
    }
    const reply = await runDesktopAiCommand({
      adminDb,
      userId: auth.user.uid,
      instruction: body.instruction,
      signal: request.signal,
    });
    return NextResponse.json({ reply }, { headers: PRIVATE });
  } catch (error) {
    if (isRequestBodyError(error)) return NextResponse.json({ error: error.message }, { status: 400, headers: PRIVATE });
    const limited = agentLimitResponse(error);
    if (limited) return limited;
    if (error instanceof FreeAllowanceExhaustedError) {
      return NextResponse.json({ error: error.message }, { status: 429, headers: PRIVATE });
    }
    log.error("The computer AI failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message.slice(0, 300) : "The computer could not do that." },
      { status: 502, headers: PRIVATE }
    );
  }
}
