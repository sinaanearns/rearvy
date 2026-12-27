import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { assistantWorkFor } from "@/lib/assistant-work/runtime";
import { WorkError } from "@/lib/assistant-work/tasks";
import { requireBusinessMember } from "@/lib/business-accounts/guard";
import { BusinessIdentityError } from "@/lib/business-accounts/ids";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("AssistantWorkApi");

function failure(error: unknown) {
  if (error instanceof WorkError) return NextResponse.json({ error: error.message }, { status: error.status });
  if (isRequestBodyError(error) || error instanceof BusinessIdentityError) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
  log.error("Assistant work request failed:", error);
  return NextResponse.json({ error: "Unable to complete the request." }, { status: 500 });
}

/** The work asked of assistants: everything for the owner, only your own requests for an employee. */
export async function GET(request: NextRequest) {
  const auth = await requireBusinessMember(request);
  if (auth.error) return auth.error;
  const { session } = auth;
  try {
    const { work } = assistantWorkFor(request, session.member.id);
    const tasks = await work.list({ memberId: session.member.id, role: session.role, businessId: session.businessId });
    return NextResponse.json({ tasks }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return failure(error);
  }
}

/** Gives an assistant an instruction. Body: { assistantId, instruction }. What happens next depends on its trust. */
export async function POST(request: NextRequest) {
  const auth = await requireBusinessMember(request);
  if (auth.error) return auth.error;
  const { session } = auth;
  try {
    const body = await readJsonRecord(request);
    if (typeof body.assistantId !== "string") return NextResponse.json({ error: "Choose an assistant." }, { status: 400 });
    const { work, alertIfOwnerNeeded } = assistantWorkFor(request, session.member.id);
    const task = await work.request({
      actor: { memberId: session.member.id, role: session.role, businessId: session.businessId },
      assistantId: body.assistantId,
      instruction: body.instruction,
    });
    // The owner is told when something is waiting on them; a failure to tell never undoes the task.
    await alertIfOwnerNeeded(task).catch((error) => log.warn("Owner alert for a task failed:", error));
    return NextResponse.json({ task }, { status: 201 });
  } catch (error) {
    return failure(error);
  }
}
