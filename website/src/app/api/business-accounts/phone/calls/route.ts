import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { createFirestoreAssistantStore } from "@/lib/business-accounts/assistant-firestore-store";
import { requireBusinessMember } from "@/lib/business-accounts/guard";
import { BusinessIdentityError } from "@/lib/business-accounts/ids";
import { adminDb } from "@/lib/firebase/admin";
import { createFirestoreCallStore } from "@/lib/phone/call-firestore-store";
import type { CallPurpose } from "@/lib/phone/compliance";
import { isE164 } from "@/lib/phone/provider";
import { requestCall } from "@/lib/phone/request-call";
import { PhoneNotConfiguredError, phoneServicesFor } from "@/lib/phone/runtime";
import { webhookUrlFor } from "@/lib/phone/webhook";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("PhoneCallsApi");

/**
 * Asks an assistant to place a call. Body: { assistantId, to, purpose,
 * objective, expectedMinutes? }.
 *
 * The call goes through the full gate (country, hours, consent, opt-outs,
 * spending caps). The owner can start a call directly; an employee's request
 * waits for the owner's approval, because an employee is not the one accountable
 * for the business's calls. A refused call says why and nothing is dialled.
 */
export async function POST(request: NextRequest) {
  const auth = await requireBusinessMember(request);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const body = await readJsonRecord(request);
    const purpose: CallPurpose | null = body.purpose === "marketing" ? "marketing" : body.purpose === "service" ? "service" : null;
    const objective = typeof body.objective === "string" ? body.objective.trim().replace(/\s+/g, " ") : "";
    const assistantId = typeof body.assistantId === "string" ? body.assistantId : "";

    if (!isE164(body.to)) return NextResponse.json({ error: "Enter the number in international format, such as +919876543210." }, { status: 400 });
    if (!purpose) return NextResponse.json({ error: 'purpose must be "service" or "marketing".' }, { status: 400 });
    if (objective.length < 3 || objective.length > 200) {
      return NextResponse.json({ error: "Say what the call is about (3 to 200 characters)." }, { status: 400 });
    }

    const assistant = await createFirestoreAssistantStore(adminDb).getAssistant(assistantId);
    const mine =
      assistant &&
      assistant.businessId === session.businessId &&
      assistant.status === "active" &&
      (session.role === "owner" || assistant.assigneeIds.includes(session.member.id));
    if (!assistant || !mine) return NextResponse.json({ error: "Assistant not found." }, { status: 404 });

    const services = phoneServicesFor(session.member.id);
    const result = await requestCall({
      business: session.business,
      assistant,
      to: body.to,
      purpose,
      objective,
      expectedMinutes: typeof body.expectedMinutes === "number" ? body.expectedMinutes : undefined,
      confidence: session.role === "owner" ? 1 : 0.5,
      answerUrlFor: (callId) => webhookUrlFor(request, "/api/phone/plivo/voice/answer", `?cid=${encodeURIComponent(callId)}`),
      newId: () => randomUUID(),
      services: { ...services, calls: createFirestoreCallStore(adminDb) },
    });

    switch (result.status) {
      case "placed":
        return NextResponse.json({ status: "placed", callId: result.callId }, { status: 201 });
      case "waiting-for-approval":
        return NextResponse.json({ status: "waiting-for-approval", requestId: result.requestId, reasons: result.reasons }, { status: 202 });
      case "refused":
        return NextResponse.json({ status: "refused", reasons: result.reasons }, { status: 422 });
      case "capped":
        return NextResponse.json({ status: "capped", error: result.message }, { status: 402 });
      case "no-number":
        return NextResponse.json({ error: "This assistant has no phone number that can be used. Assign one on the Phone page." }, { status: 409 });
      case "unsupported":
        return NextResponse.json({ error: result.message }, { status: 422 });
      default:
        return NextResponse.json({ status: "failed", error: result.message }, { status: result.retryable ? 502 : 400 });
    }
  } catch (error) {
    if (error instanceof PhoneNotConfiguredError) return NextResponse.json({ error: error.message }, { status: 503 });
    if (isRequestBodyError(error) || error instanceof BusinessIdentityError) {
      return NextResponse.json({ error: (error as Error).message }, { status: 400 });
    }
    log.error("Requesting a call failed:", error);
    return NextResponse.json({ error: "Unable to complete the request." }, { status: 500 });
  }
}
