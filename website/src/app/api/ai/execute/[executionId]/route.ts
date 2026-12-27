import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { getNativeExecution } from "@/lib/ai/execution/brain";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";

const log = createServerLogger("NativeExecutionStatusApi");

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ executionId: string }> }
) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  const { executionId } = await params;
  if (!executionId) {
    return NextResponse.json({ error: "executionId is required." }, { status: 400 });
  }

  try {
    const execution = await getNativeExecution(executionId, user.uid);
    if (!execution) {
      return NextResponse.json({ error: "Execution not found." }, { status: 404 });
    }

    return NextResponse.json(execution, {
      status: execution.needsApproval ? 202 : 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (statusError) {
    log.error("Native execution status lookup failed:", statusError);
    return NextResponse.json(
      { error: "Unable to read execution status." },
      { status: 500 }
    );
  }
}
