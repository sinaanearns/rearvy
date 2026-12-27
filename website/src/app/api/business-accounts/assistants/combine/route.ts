import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { assistantServiceFor, assistantView } from "@/lib/business-accounts/assistant-runtime";
import { AssistantError } from "@/lib/business-accounts/assistants";
import { requireBusinessMember } from "@/lib/business-accounts/guard";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("BusinessAssistantCombineApi");

/**
 * Owner: combine two assistants ({ targetId, sourceId }) or undo a combine
 * ({ undoSnapshotId }) within its 30-day window.
 */
export async function POST(request: NextRequest) {
  const auth = await requireBusinessMember(request, { role: "owner" });
  if (auth.error) return auth.error;
  const { session } = auth;
  const actor = { memberId: session.member.id, role: session.role, businessId: session.businessId };
  const service = assistantServiceFor(actor);

  try {
    const body = await readJsonRecord(request);
    if (typeof body.undoSnapshotId === "string") {
      const restored = await service.undoCombine(actor, body.undoSnapshotId);
      return NextResponse.json({ assistant: assistantView(restored) });
    }
    if (typeof body.targetId !== "string" || typeof body.sourceId !== "string") {
      return NextResponse.json({ error: "Choose the assistant to keep and the one to fold into it." }, { status: 400 });
    }
    const { target, snapshotId } = await service.combine(actor, body.targetId, body.sourceId);
    return NextResponse.json({ assistant: assistantView(target), undoSnapshotId: snapshotId }, { status: 201 });
  } catch (error) {
    if (isRequestBodyError(error)) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof AssistantError) return NextResponse.json({ error: error.message }, { status: error.status });
    log.error("Combine failed:", error);
    return NextResponse.json({ error: "Unable to complete the request." }, { status: 500 });
  }
}
