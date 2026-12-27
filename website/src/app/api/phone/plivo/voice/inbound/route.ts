import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

import { businessStore } from "@/lib/business-accounts/runtime";
import { createAssistantAlertRecord } from "@/lib/assistant-alerts-store";
import { createFirestoreAssistantStore } from "@/lib/business-accounts/assistant-firestore-store";
import { adminDb } from "@/lib/firebase/admin";
import { platformKillSwitch } from "@/lib/platform/kill-switch-runtime";
import { stepToXml } from "@/lib/phone/conversation";
import { createFirestoreContactStore, createFirestoreNumberStore } from "@/lib/phone/firestore-stores";
import { createContacts } from "@/lib/phone/contacts";
import { isGenuinePlivoRequest, parseWebhookBody, webhookUrlFor } from "@/lib/phone/webhook";
import { createVoiceFlow } from "@/lib/phone/voice-runtime";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";

const log = createServerLogger("PlivoVoiceInbound");

const xml = (body: string) => new NextResponse(body, { headers: { "Content-Type": "text/xml" } });
const unavailable = `<?xml version="1.0" encoding="UTF-8"?><Response><Speak>This number is not available right now. Goodbye.</Speak><Hangup/></Response>`;

const e164 = (value: string) => (value.startsWith("+") ? value : `+${value}`);

/**
 * The Answer URL for a business number: someone is calling it. The request must
 * be signed by Plivo. The number decides which business and assistant answer; a
 * number that is released, unpaid, or has no assistant is not answered. The call
 * opens by saying the caller has reached an AI assistant.
 */
export async function POST(request: NextRequest) {
  const params = parseWebhookBody(await request.text());
  if (!isGenuinePlivoRequest(request, params)) return new NextResponse("Forbidden", { status: 403 });

  try {
    // A paused platform does not answer new calls.
    if ((await platformKillSwitch.status()).paused) return xml(unavailable);
    const to = e164(params.To ?? "");
    const from = e164(params.From ?? "");
    const owned = await createFirestoreNumberStore(adminDb).get(to);
    if (!owned || owned.status !== "active" || owned.unpaid || !owned.assistantId) return xml(unavailable);

    const business = await businessStore().getBusiness(owned.businessId);
    if (!business || business.status !== "active") return xml(unavailable);
    const assistant = await createFirestoreAssistantStore(adminDb).getAssistant(owned.assistantId);
    if (!assistant || assistant.status !== "active" || assistant.businessId !== business.id) return xml(unavailable);

    // A caller on the business's own do-not-contact list can still reach us, but the call is noted.
    await createContacts({ store: createFirestoreContactStore(adminDb) }).checksFor({ businessId: business.id, number: from, country: owned.country });

    const id = randomUUID();
    const result = await createVoiceFlow().answerInbound({
      id,
      business: { id: business.id, name: business.name },
      assistant: { id: assistant.id, name: assistant.name },
      from,
      recording: false,
    });
    const actionUrl = webhookUrlFor(request, "/api/phone/plivo/voice/turn", `?cid=${encodeURIComponent(id)}`);

    // Let the owner know someone rang, without a transcript.
    const ownerUid = (await businessStore().listMembers(business.id)).find((m) => m.role === "owner" && m.status === "active")?.uid;
    if (ownerUid) {
      void createAssistantAlertRecord({
        db: adminDb,
        userId: ownerUid,
        title: "Your assistant answered a call",
        summary: `Call from ${from}`,
        messageText: `${assistant.name ?? "Your assistant"} answered a call from ${from}.`,
        severity: "info",
        source: "phone-call",
        idempotencyKey: `${id}:answered`,
      }).catch(() => undefined);
    }
    return xml(stepToXml(result.step, { country: result.state.country, actionUrl }));
  } catch (error) {
    log.error("Answering an inbound call failed:", error);
    return xml(unavailable);
  }
}
