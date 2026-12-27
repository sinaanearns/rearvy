import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { requireBusinessMember } from "@/lib/business-accounts/guard";
import { BusinessIdentityError } from "@/lib/business-accounts/ids";
import { ApprovalError } from "@/lib/phone/approvals";
import { createContacts } from "@/lib/phone/contacts";
import { createFirestoreContactStore } from "@/lib/phone/firestore-stores";
import { PhoneNotConfiguredError, phoneServicesFor } from "@/lib/phone/runtime";
import { countryFromE164 } from "@/lib/phone/provider";
import { strictestRecipientHour } from "@/lib/phone/time";
import { adminDb } from "@/lib/firebase/admin";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("PhoneApprovalsApi");

function failure(error: unknown) {
  if (error instanceof PhoneNotConfiguredError) return NextResponse.json({ error: error.message }, { status: 503 });
  if (isRequestBodyError(error) || error instanceof BusinessIdentityError) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
  if (error instanceof ApprovalError) return NextResponse.json({ error: error.message }, { status: error.status });
  log.error("Phone approvals request failed:", error);
  return NextResponse.json({ error: "Unable to complete the request." }, { status: 500 });
}

/** Calls waiting for the owner's decision. Owner only. */
export async function GET(request: NextRequest) {
  const auth = await requireBusinessMember(request, { role: "owner" });
  if (auth.error) return auth.error;
  try {
    const { approvals } = phoneServicesFor(auth.session.member.id);
    const pending = await approvals.listPending(auth.session.businessId);
    return NextResponse.json(
      {
        requests: pending.map(({ id, assistantId, to, purpose, reasons, createdAt, expiresAt }) => ({
          id,
          assistantId,
          to,
          purpose,
          reasons,
          createdAt,
          expiresAt,
        })),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return failure(error);
  }
}

/**
 * Body { id, action: "approve" | "reject" }. Approving does not skip any check:
 * the server re-reads consent and opt-outs and works out the recipient's local
 * time itself, then runs the call through the full compliance gate.
 */
export async function POST(request: NextRequest) {
  const auth = await requireBusinessMember(request, { role: "owner" });
  if (auth.error) return auth.error;
  try {
    const body = await readJsonRecord(request);
    const id = typeof body.id === "string" ? body.id : "";
    const { approvals } = phoneServicesFor(auth.session.member.id);
    const decidedBy = auth.session.member.id;

    if (body.action === "reject") {
      const record = await approvals.reject({ businessId: auth.session.businessId, id, decidedBy });
      return NextResponse.json({ status: record.status });
    }
    if (body.action !== "approve") return NextResponse.json({ error: "Unknown action." }, { status: 400 });

    const pending = (await approvals.listPending(auth.session.businessId)).find((record) => record.id === id);
    if (!pending) return NextResponse.json({ error: "Request not found." }, { status: 404 });
    const country = countryFromE164(pending.to) ?? "";
    const contacts = createContacts({ store: createFirestoreContactStore(adminDb) });
    const checks = await contacts.checksFor({ businessId: auth.session.businessId, number: pending.to, country });

    const { record, result } = await approvals.approve({
      businessId: auth.session.businessId,
      id,
      decidedBy,
      fresh: { recipientLocalHour: strictestRecipientHour(country, new Date()), ...checks },
    });
    return NextResponse.json({
      status: record.status,
      reasons: record.reasons,
      placed: result.status === "placed",
    });
  } catch (error) {
    return failure(error);
  }
}
