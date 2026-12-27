import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { requireBusinessMember } from "@/lib/business-accounts/guard";
import { createFirestoreContactStore } from "@/lib/phone/firestore-stores";
import { ContactError, createContacts } from "@/lib/phone/contacts";
import { adminDb } from "@/lib/firebase/admin";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("PhoneContactsApi");

/**
 * Body { action, number, ... }:
 *  - consent { source, evidence }   records that someone agreed to be called, with proof. Owner only.
 *  - optOut  { channel? }           records that someone asked not to be called. Any member may record
 *                                   this, because honouring a request must never need an approval.
 * Consent never needs a carrier, so this works even when phone calling is not set up.
 */
export async function POST(request: NextRequest) {
  const auth = await requireBusinessMember(request);
  if (auth.error) return auth.error;
  const { session } = auth;
  const contacts = createContacts({ store: createFirestoreContactStore(adminDb) });

  try {
    const body = await readJsonRecord(request);
    if (body.action === "optOut") {
      const record = await contacts.recordOptOut({
        businessId: session.businessId,
        number: body.number,
        channel: typeof body.channel === "string" && body.channel ? body.channel : "member report",
      });
      return NextResponse.json({ optOut: record });
    }
    if (body.action === "consent") {
      if (session.role !== "owner") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      const record = await contacts.recordConsent({
        businessId: session.businessId,
        number: body.number,
        source: body.source,
        evidence: body.evidence,
        recordedBy: session.member.id,
      });
      return NextResponse.json({ consent: record }, { status: 201 });
    }
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (error) {
    if (isRequestBodyError(error)) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof ContactError) return NextResponse.json({ error: error.message }, { status: 400 });
    log.error("Phone contacts request failed:", error);
    return NextResponse.json({ error: "Unable to complete the request." }, { status: 500 });
  }
}
