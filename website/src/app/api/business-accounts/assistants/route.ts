import { NextRequest, NextResponse } from "next/server";

import { assistantServiceFor, assistantView } from "@/lib/business-accounts/assistant-runtime";
import { requireBusinessMember } from "@/lib/business-accounts/guard";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("BusinessAssistantsApi");

/** The signed-in person's assistants: the owner sees all, an employee sees their own. */
export async function GET(request: NextRequest) {
  const auth = await requireBusinessMember(request);
  if (auth.error) return auth.error;
  try {
    const { session } = auth;
    const actor = { memberId: session.member.id, role: session.role, businessId: session.businessId };
    const items = await assistantServiceFor(actor).list(actor);
    return NextResponse.json({ items: items.map(assistantView) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    log.error("Listing assistants failed:", error);
    return NextResponse.json({ error: "Unable to load assistants." }, { status: 500 });
  }
}
