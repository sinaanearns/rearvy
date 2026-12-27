import { NextResponse, type NextRequest } from "next/server";
import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { requireAuth } from "@/lib/firebase/middleware";
import { adminDb } from "@/lib/firebase/admin";
import { executeGoal } from "@/lib/ai/execution/brain";
import type { ExecutionContext } from "@/lib/ai/execution/brain";
import { createServerLogger } from "@/lib/server-logger";
import {
  normalizeExecutionApprovalMode,
  normalizeExecutionMaxSteps,
} from "@/lib/ai/execution/policy";

export const runtime = "nodejs";
export const maxDuration = 300;

const log = createServerLogger("ExecutionApi");

export async function POST(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) {
    return error;
  }

  try {
    const payload = await readJsonRecord(request);
    const message = typeof payload.message === "string" ? payload.message.trim() : "";
    const projectId = typeof payload.projectId === "string" ? payload.projectId : null;
    const chatId = typeof payload.chatId === "string" ? payload.chatId : null;
    const isDesktopApp = payload.isDesktopApp === true;
    const approvalMode = normalizeExecutionApprovalMode(payload.approvalMode);
    const maxSteps = normalizeExecutionMaxSteps(payload.maxSteps);
    const rawIdempotencyKey =
      request.headers.get("idempotency-key") ?? payload.idempotencyKey;
    const idempotencyKey =
      typeof rawIdempotencyKey === "string" ? rawIdempotencyKey.trim() : null;

    if (!message) {
      return NextResponse.json({ error: "message is required." }, { status: 400 });
    }
    if (idempotencyKey && idempotencyKey.length > 256) {
      return NextResponse.json(
        { error: "Idempotency-Key must be 256 characters or fewer." },
        { status: 400 },
      );
    }

    const ctx: ExecutionContext = {
      userId: user.uid,
      projectId,
      chatId,
      isDesktopApp,
      allowedMcpServerIds: Array.isArray(payload.allowedMcpServerIds) ? payload.allowedMcpServerIds : null,
      allowedTools: Array.isArray(payload.allowedTools) ? payload.allowedTools : null,
      idempotencyKey,
      approvalMode,
      maxSteps,
    };

    const result = await executeGoal(message, ctx);

    return NextResponse.json({
      ...result,
      approvalMode,
      maxSteps,
      receivedAt: new Date().toISOString(),
    }, { status: result.needsApproval ? 202 : 200 });
  } catch (routeError) {
    if (isRequestBodyError(routeError)) {
      return NextResponse.json({ error: routeError.message }, { status: 400 });
    }

    log.error("Execution API error:", routeError);
    return NextResponse.json(
      {
        error: "Execution failed.",
        detail: routeError instanceof Error ? routeError.message : String(routeError),
      },
      { status: 500 }
    );
  }
}
