import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { resumeNativeExecution } from "@/lib/ai/execution/brain";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";
export const maxDuration = 300;

const log = createServerLogger("NativeExecutionApprovalApi");

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ executionId: string }> }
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
    const execution = await resumeNativeExecution(executionId, {
      userId: user.uid,
      isDesktopApp,
    });

    return NextResponse.json(execution, {
      status: execution.needsApproval ? 202 : 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (approvalError) {
    const message = approvalError instanceof Error ? approvalError.message : String(approvalError);

    if (/not found|access denied/i.test(message)) {
      return NextResponse.json({ error: "Execution not found." }, { status: 404 });
    }

    if (/must be resumed|already running|not awaiting/i.test(message)) {
      return NextResponse.json({ error: message }, { status: 409 });
    }

    log.error("Native execution approval failed:", approvalError);
    return NextResponse.json(
      { error: "Unable to resume the approved execution." },
      { status: 500 }
    );
  }
}
