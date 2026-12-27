import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { FreeAllowanceExhaustedError } from "@/lib/chat/free-cloud-gate";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import { decideWindowsStep, WindowsStepError } from "@/lib/work/agent/computer/windows/windows-step";

export const runtime = "nodejs";
export const maxDuration = 60;

const log = createServerLogger("WindowsStepApi");
const PRIVATE = { "Cache-Control": "private, no-store" };

/**
 * The AI half of the user's own Windows computer. The desktop app sends one screenshot of that machine and what has
 * been done so far; this answers with the next click, key or "done". The machine itself is never reachable from here.
 */
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const body = await readJsonRecord(request);
    if (typeof body.instruction !== "string" || typeof body.screenshot !== "string") {
      return NextResponse.json({ error: "Send the instruction and a screenshot." }, { status: 400, headers: PRIVATE });
    }
    const step = await decideWindowsStep({
      userId: auth.user.uid,
      instruction: body.instruction,
      screenshotBase64: body.screenshot,
      width: Number.isFinite(body.width) ? Number(body.width) : 1280,
      height: Number.isFinite(body.height) ? Number(body.height) : 720,
      history: Array.isArray(body.history) ? body.history.filter((line): line is string => typeof line === "string").slice(-12) : [],
      signal: request.signal,
    });
    return NextResponse.json({ step }, { headers: PRIVATE });
  } catch (error) {
    if (isRequestBodyError(error)) return NextResponse.json({ error: error.message }, { status: 400, headers: PRIVATE });
    if (error instanceof FreeAllowanceExhaustedError) return NextResponse.json({ error: error.message }, { status: 429, headers: PRIVATE });
    if (error instanceof WindowsStepError) return NextResponse.json({ error: error.message }, { status: 422, headers: PRIVATE });
    log.error("The Windows step failed:", error);
    // Say why (the model provider's own reason, trimmed) so a failure can be acted on instead of only retried.
    const reason = error instanceof Error ? error.message.replace(/\s+/g, " ").trim().slice(0, 240) : "";
    return NextResponse.json(
      { error: reason ? `The computer could not decide its next step: ${reason}` : "The computer could not decide its next step." },
      { status: 502, headers: PRIVATE }
    );
  }
}
