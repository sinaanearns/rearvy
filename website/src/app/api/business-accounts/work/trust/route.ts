import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { ABILITIES, LEVELS, type Ability, type TrustLevel } from "@/lib/assistant-work/autonomy";
import { assistantWorkFor } from "@/lib/assistant-work/runtime";
import { WorkError } from "@/lib/assistant-work/tasks";
import { requireBusinessMember } from "@/lib/business-accounts/guard";
import { BusinessIdentityError } from "@/lib/business-accounts/ids";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("AssistantTrustApi");

function failure(error: unknown) {
  if (error instanceof WorkError) return NextResponse.json({ error: error.message }, { status: error.status });
  if (isRequestBodyError(error) || error instanceof BusinessIdentityError) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
  log.error("Assistant trust request failed:", error);
  return NextResponse.json({ error: "Unable to complete the request." }, { status: 500 });
}

/** How much an assistant is trusted for each kind of action. Query: ?assistantId= */
export async function GET(request: NextRequest) {
  const auth = await requireBusinessMember(request);
  if (auth.error) return auth.error;
  const { session } = auth;
  try {
    const assistantId = request.nextUrl.searchParams.get("assistantId") ?? "";
    const { work } = assistantWorkFor(request, session.member.id);
    const trust = await work.trust({ memberId: session.member.id, role: session.role, businessId: session.businessId }, assistantId);
    return NextResponse.json({ trust }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return failure(error);
  }
}

/**
 * Owner only. Body: { assistantId, ability, level?, allowAutonomy? }. Lowers
 * or sets how much an assistant may do alone, or lets an ability that has
 * earned it act entirely alone. Signatures and payments can never be raised.
 */
export async function POST(request: NextRequest) {
  const auth = await requireBusinessMember(request, { role: "owner" });
  if (auth.error) return auth.error;
  const { session } = auth;
  try {
    const body = await readJsonRecord(request);
    const ability = (ABILITIES as readonly string[]).includes(body.ability as string) ? (body.ability as Ability) : null;
    if (!ability) return NextResponse.json({ error: "Unknown ability." }, { status: 400 });
    const level = (LEVELS as readonly string[]).includes(body.level as string) ? (body.level as TrustLevel) : undefined;
    if (typeof body.assistantId !== "string") return NextResponse.json({ error: "Choose an assistant." }, { status: 400 });
    const { work } = assistantWorkFor(request, session.member.id);
    await work.setTrust({
      actor: { memberId: session.member.id, role: session.role, businessId: session.businessId },
      assistantId: body.assistantId,
      ability,
      level,
      allowAutonomy: body.allowAutonomy === true,
    });
    const trust = await work.trust({ memberId: session.member.id, role: session.role, businessId: session.businessId }, body.assistantId);
    return NextResponse.json({ trust });
  } catch (error) {
    return failure(error);
  }
}
