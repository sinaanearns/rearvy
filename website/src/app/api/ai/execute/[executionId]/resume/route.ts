import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { recoverNativeExecution } from "@/lib/ai/execution/brain";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";
export const maxDuration = 300;

const log = createServerLogger("NativeExecutionRecoveryApi");

/** Recovers an expired native worker without approving a new action. */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ executionId: string }> },
) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  const { executionId } = await params;
  if (!executionId) {
    return NextResponse.json({ error: "executionId is required." }, { status: 400 });
  }

  const desktopHeader = request.headers.get("x-rearvy-desktop") || "";
  const isDesktopApp =
    desktopHeader === "1" ||
    desktopHeader.toLowerCase() === "true" ||
    request.headers.get("user-agent")?.toLowerCase().includes("electron") ||
    false;

  try {
    const execution = await recoverNativeExecution(executionId, {
      userId: user.uid,
      isDesktopApp,
    });

    return NextResponse.json(execution, {
      status: execution.needsApproval ? 202 : 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (recoveryError) {
    const message = recoveryError instanceof Error ? recoveryError.message : String(recoveryError);

    if (/not found|access denied/i.test(message)) {
      return NextResponse.json({ error: "Execution not found." }, { status: 404 });
    }

    if (/must be resumed/i.test(message)) {
      return NextResponse.json({ error: message }, { status: 409 });
    }

    log.error("Native execution recovery failed:", recoveryError);
    return NextResponse.json(
      { error: "Unable to recover this execution." },
      { status: 500 },
    );
  }
}
