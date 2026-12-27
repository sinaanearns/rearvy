import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { requireBusinessMember } from "@/lib/business-accounts/guard";
import { BusinessIdentityError } from "@/lib/business-accounts/ids";
import { businessAccountsFor } from "@/lib/business-accounts/runtime";
import { BusinessAccountsError } from "@/lib/business-accounts/service";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("BusinessMembersApi");

/**
 * Owner: disables or re-enables an employee ({ memberId, disabled }), or saves an employee's own phone number
 * ({ memberId, phone }; an empty phone removes it).
 */
export async function PATCH(request: NextRequest) {
  const auth = await requireBusinessMember(request, { role: "owner" });
  if (auth.error) return auth.error;
  try {
    const body = await readJsonRecord(request);
    if ("phone" in body && body.disabled === undefined) {
      const member = await businessAccountsFor(auth.session.member.id).setMemberPhone({
        businessId: auth.session.businessId,
        memberId: body.memberId,
        phone: body.phone,
        actorMemberId: auth.session.member.id,
      });
      return NextResponse.json({ member: { id: member.id, phone: member.phone ?? null } });
    }
    if (typeof body.disabled !== "boolean") {
      return NextResponse.json({ error: "disabled must be true or false." }, { status: 400 });
    }
    const member = await businessAccountsFor(auth.session.member.id).setMemberDisabled({
      businessId: auth.session.businessId,
      memberId: body.memberId,
      disabled: body.disabled,
      actorMemberId: auth.session.member.id,
    });
    return NextResponse.json({ member: { id: member.id, status: member.status } });
  } catch (error) {
    if (isRequestBodyError(error)) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof BusinessIdentityError) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof BusinessAccountsError) return NextResponse.json({ error: error.message }, { status: error.status });
    log.error("Member update failed:", error);
    return NextResponse.json({ error: "Unable to complete the request." }, { status: 500 });
  }
}
