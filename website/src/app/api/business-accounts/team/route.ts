import { NextRequest, NextResponse } from "next/server";

import { businessAccountsFor } from "@/lib/business-accounts/runtime";
import { requireBusinessMember } from "@/lib/business-accounts/guard";
import { BusinessAccountsError } from "@/lib/business-accounts/service";
import { BusinessIdentityError } from "@/lib/business-accounts/ids";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("BusinessTeamApi");

function failure(error: unknown) {
  if (error instanceof BusinessIdentityError) return NextResponse.json({ error: error.message }, { status: 400 });
  if (error instanceof BusinessAccountsError) return NextResponse.json({ error: error.message }, { status: error.status });
  log.error("Team request failed:", error);
  return NextResponse.json({ error: "Unable to complete the request." }, { status: 500 });
}

/** The owner's view of their team: members and invites, with no secrets. */
export async function GET(request: NextRequest) {
  const auth = await requireBusinessMember(request, { role: "owner" });
  if (auth.error) return auth.error;
  try {
    const { members, invites } = await businessAccountsFor(auth.session.member.id).listTeam(auth.session.businessId);
    return NextResponse.json(
      {
        business: { id: auth.session.business.id, name: auth.session.business.name },
        members: members.map(({ id, employeeName, role, status, createdAt, phone }) => ({
          id,
          employeeName,
          role,
          status,
          createdAt,
          phone: phone ?? null,
        })),
        // The invite ID is a token hash: it can revoke an invite but never redeem one.
        invites: invites
          .filter(
            (invite) =>
              invite.role === "employee" && invite.status === "pending" && Date.parse(invite.expiresAt) > Date.now()
          )
          .map(({ id, status, createdAt, expiresAt }) => ({ id, status, createdAt, expiresAt })),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return failure(error);
  }
}
