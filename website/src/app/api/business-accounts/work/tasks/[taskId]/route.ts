import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { assistantWorkFor } from "@/lib/assistant-work/runtime";
import { WorkError } from "@/lib/assistant-work/tasks";
import { requireBusinessMember } from "@/lib/business-accounts/guard";
import { BusinessIdentityError } from "@/lib/business-accounts/ids";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("AssistantWorkTaskApi");

/**
 * A decision on one task. Body: { action: "approve" | "reject" | "flag" |
 * "confirm" | "judge", edits?: { text?, objective? }, right?: boolean }.
 * Money and signatures can only be approved by the owner; the work layer
 * enforces it, not this route.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ taskId: string }> }) {
  const auth = await requireBusinessMember(request);
  if (auth.error) return auth.error;
  const { session } = auth;
  try {
    const { taskId } = await context.params;
    const body = await readJsonRecord(request);
    const actor = { memberId: session.member.id, role: session.role, businessId: session.businessId };
    const { work } = assistantWorkFor(request, session.member.id);

    switch (body.action) {
      case "approve": {
        const edits = body.edits && typeof body.edits === "object" ? (body.edits as Record<string, unknown>) : {};
        return NextResponse.json({
          task: await work.approve({
            actor,
            taskId,
            edits: {
              text: typeof edits.text === "string" ? edits.text : undefined,
              objective: typeof edits.objective === "string" ? edits.objective : undefined,
            },
          }),
        });
      }
      case "reject":
        return NextResponse.json({ task: await work.reject({ actor, taskId }) });
      case "flag":
        return NextResponse.json({ task: await work.flag({ actor, taskId }) });
      case "confirm":
        return NextResponse.json({ task: await work.confirm({ actor, taskId }) });
      case "judge":
        return NextResponse.json({ task: await work.judgeSuggestion({ actor, taskId, right: body.right === true }) });
      default:
        return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    }
  } catch (error) {
    if (error instanceof WorkError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (isRequestBodyError(error) || error instanceof BusinessIdentityError) {
      return NextResponse.json({ error: (error as Error).message }, { status: 400 });
    }
    log.error("Assistant task decision failed:", error);
    return NextResponse.json({ error: "Unable to complete the request." }, { status: 500 });
  }
}
