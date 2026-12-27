import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { cancelNativeExecution } from "@/lib/ai/execution/brain";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";

const log = createServerLogger("NativeExecutionCancelApi");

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

  try {
    const execution = await cancelNativeExecution(executionId, user.uid);
    return NextResponse.json(execution, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (cancelError) {
    const message = cancelError instanceof Error ? cancelError.message : String(cancelError);

    if (/not found|access denied/i.test(message)) {
      return NextResponse.json({ error: "Execution not found." }, { status: 404 });
    }

    if (/already running|cannot be cancelled/i.test(message)) {
      return NextResponse.json({ error: message }, { status: 409 });
    }

    log.error("Native execution cancellation failed:", cancelError);
    return NextResponse.json(
      { error: "Unable to cancel this execution." },
      { status: 500 }
    );
  }
}
