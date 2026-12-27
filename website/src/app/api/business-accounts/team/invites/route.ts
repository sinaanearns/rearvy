import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { requireBusinessMember } from "@/lib/business-accounts/guard";
import { BusinessIdentityError } from "@/lib/business-accounts/ids";
import { businessAccountsFor } from "@/lib/business-accounts/runtime";
import { BusinessAccountsError } from "@/lib/business-accounts/service";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("BusinessInvitesApi");

function failure(error: unknown) {
  if (isRequestBodyError(error)) return NextResponse.json({ error: error.message }, { status: 400 });
  if (error instanceof BusinessIdentityError) return NextResponse.json({ error: error.message }, { status: 400 });
  if (error instanceof BusinessAccountsError) return NextResponse.json({ error: error.message }, { status: error.status });
  log.error("Invite request failed:", error);
  return NextResponse.json({ error: "Unable to complete the request." }, { status: 500 });
}

/** Owner: creates a one-time employee invite. The link is returned once. */
export async function POST(request: NextRequest) {
  const auth = await requireBusinessMember(request, { role: "owner" });
  if (auth.error) return auth.error;
  try {
    const { token, invite } = await businessAccountsFor(auth.session.member.id).issueEmployeeInvite(
      auth.session.businessId
    );
    return NextResponse.json(
      { inviteUrl: `${request.nextUrl.origin}/invite/${token}`, expiresAt: invite.expiresAt },
      { status: 201, headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return failure(error);
  }
}

/** Owner: revokes a pending invite by its ID. */
export async function DELETE(request: NextRequest) {
  const auth = await requireBusinessMember(request, { role: "owner" });
  if (auth.error) return auth.error;
  try {
    const body = await readJsonRecord(request);
    await businessAccountsFor(auth.session.member.id).revokeInvite(auth.session.businessId, body.inviteId);
    return NextResponse.json({ revoked: true });
  } catch (error) {
    return failure(error);
  }
}
