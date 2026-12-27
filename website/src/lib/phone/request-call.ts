import type { AssistantRecord } from "../business-accounts/assistants";
import type { BusinessRecord } from "../business-accounts/service";
import type { CallPurpose } from "./compliance";
import type { CallApprovals } from "./approvals";
import type { Contacts } from "./contacts";
import type { CallStore } from "./call-flow";
import type { ConversationState } from "./conversation";
import type { Numbers } from "./numbers";
import { countryFromE164, isE164 } from "./provider";
import type { createPhoneService } from "./service";
import { strictestRecipientHour } from "./time";

/**
 * Asks an assistant to place a call, end to end: its number, the conversation
 * record, the compliance gate and spending caps, and the owner-approval queue.
 * Shared by the Phone page and by the assistant's own work, so both go through
 * exactly the same checks.
 */

export type RequestCallResult =
  | { status: "placed"; callId: string }
  | { status: "waiting-for-approval"; requestId: string; reasons: string[] }
  | { status: "refused"; reasons: string[] }
  | { status: "capped"; message: string }
  | { status: "no-number" }
  | { status: "unsupported"; message: string }
  | { status: "failed"; message: string; retryable: boolean };

export async function requestCall(input: {
  business: Pick<BusinessRecord, "id" | "name" | "platformCeilingUsdMonthly" | "caps" | "phoneCountries">;
  assistant: Pick<AssistantRecord, "id" | "name" | "caps">;
  to: unknown;
  purpose: CallPurpose;
  objective: string;
  expectedMinutes?: number;
  /** How sure the assistant counts as. Below 0.7 the call waits for the owner. */
  confidence: number;
  answerUrlFor: (callId: string) => string;
  newId: () => string;
  now?: () => Date;
  services: {
    phone: ReturnType<typeof createPhoneService>;
    numbers: Numbers;
    contacts: Contacts;
    approvals: CallApprovals;
    calls: CallStore;
  };
}): Promise<RequestCallResult> {
  if (!isE164(input.to)) return { status: "unsupported", message: "The number must be in international format, such as +919876543210." };
  const country = countryFromE164(input.to);
  if (!country) return { status: "unsupported", message: "Calling this country is not supported yet." };

  const { phone, numbers, contacts, approvals, calls } = input.services;
  const number = await numbers.numberFor(input.business.id, input.assistant.id);
  if (!number) return { status: "no-number" };

  const now = input.now ? input.now() : new Date();
  const callId = input.newId();
  const state: ConversationState = {
    id: callId,
    businessId: input.business.id,
    businessName: input.business.name,
    assistantId: input.assistant.id,
    assistantName: input.assistant.name,
    direction: "outbound",
    country,
    counterpart: input.to,
    objective: input.objective,
    recording: false,
    startedAt: now.toISOString(),
    turns: [],
    silences: 0,
    status: "active",
    endReason: null,
    needsCallback: false,
    optedOut: false,
  };
  await calls.save(state);

  const checks = await contacts.checksFor({ businessId: input.business.id, number: input.to, country });
  const callInput = {
    business: {
      id: input.business.id,
      name: input.business.name,
      platformCeilingUsdMonthly: input.business.platformCeilingUsdMonthly,
      caps: input.business.caps,
    },
    assistant: { id: input.assistant.id, name: input.assistant.name, caps: input.assistant.caps ?? null },
    from: number.number,
    to: input.to,
    purpose: input.purpose,
    enabledCountries: input.business.phoneCountries ?? [],
    confidence: input.confidence,
    recording: false,
    expectedMinutes: input.expectedMinutes && input.expectedMinutes > 0 && input.expectedMinutes <= 10 ? input.expectedMinutes : 3,
    answerUrl: input.answerUrlFor(callId),
  };
  const result = await phone.placeOutboundCall({ ...callInput, recipientLocalHour: strictestRecipientHour(country, now), ...checks });

  if (result.status === "placed") return { status: "placed", callId };

  // Nothing was dialled: close the conversation record.
  await calls.save({ ...state, status: "ended", endReason: "error" });
  if (result.status === "needs-approval") {
    const queued = await approvals.enqueue({ request: callInput, reasons: result.reasons });
    return { status: "waiting-for-approval", requestId: queued.id, reasons: result.reasons };
  }
  if (result.status === "refused") return { status: "refused", reasons: result.reasons };
  if (result.status === "capped") return { status: "capped", message: result.blockedBy };
  return { status: "failed", message: result.message, retryable: result.retryable };
}
