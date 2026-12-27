import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { requireBusinessMember } from "@/lib/business-accounts/guard";
import { BusinessIdentityError } from "@/lib/business-accounts/ids";
import { businessAccountsFor } from "@/lib/business-accounts/runtime";
import { BusinessAccountsError } from "@/lib/business-accounts/service";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("MemberPhoneApi");

function failure(error: unknown) {
  if (isRequestBodyError(error) || error instanceof BusinessIdentityError) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
  if (error instanceof BusinessAccountsError) return NextResponse.json({ error: error.message }, { status: error.status });
  log.error("Phone number request failed:", error);
  return NextResponse.json({ error: "Unable to complete the request." }, { status: 500 });
}

/** The signed-in member's own phone number, or null. */
export async function GET(request: NextRequest) {
  const auth = await requireBusinessMember(request);
  if (auth.error) return auth.error;
  return NextResponse.json({ phone: auth.session.member.phone ?? null }, { headers: { "Cache-Control": "no-store" } });
}

/** Saves the signed-in member's own phone number. Body: { phone }; an empty phone removes it. */
export async function PUT(request: NextRequest) {
  const auth = await requireBusinessMember(request);
  if (auth.error) return auth.error;
  try {
    const body = await readJsonRecord(request);
    const member = await businessAccountsFor(auth.session.member.id).setMemberPhone({
      businessId: auth.session.businessId,
      memberId: auth.session.member.id,
      phone: body.phone,
      actorMemberId: auth.session.member.id,
    });
    return NextResponse.json({ phone: member.phone ?? null });
  } catch (error) {
    return failure(error);
  }
}
