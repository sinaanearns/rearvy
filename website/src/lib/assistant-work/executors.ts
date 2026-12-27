import type { AssistantRecord } from "../business-accounts/assistants";
import type { BusinessRecord } from "../business-accounts/service";
import type { CallApprovals } from "../phone/approvals";
import type { CallStore } from "../phone/call-flow";
import type { Contacts } from "../phone/contacts";
import type { Numbers } from "../phone/numbers";
import { requestCall } from "../phone/request-call";
import { requestText } from "../phone/request-text";
import type { createPhoneService } from "../phone/service";
import type { createSmsService } from "../phone/sms";
import { callConfidence } from "./autonomy";
import type { ExecuteTool } from "./tasks";

/**
 * Runs the real action behind an approved or trusted proposal. Calls and texts
 * go through exactly the same gate as the Phone page. Signatures and payments
 * are only ever prepared: the owner receives the details and does them.
 */

export interface PhoneServices {
  phone: ReturnType<typeof createPhoneService>;
  numbers: Numbers;
  contacts: Contacts;
  approvals: CallApprovals;
  calls: CallStore;
  sms: ReturnType<typeof createSmsService>;
}

export function createToolExecutor(deps: {
  business: (id: string) => Promise<BusinessRecord | null>;
  assistant: (id: string) => Promise<AssistantRecord | null>;
  addNote: (assistant: AssistantRecord, text: string) => Promise<void>;
  /** Throws when phone calling is not set up on this deployment. */
  phoneServices: () => PhoneServices;
  answerUrlFor: (callId: string) => string;
  /** Tells the owner (in the app, and on their chat channels) that something needs them. */
  notifyOwner: (input: { businessId: string; title: string; text: string; key: string }) => Promise<void>;
  newId: () => string;
  now?: () => Date;
}): ExecuteTool {
  return async (proposal, { task, level }) => {
    try {
      const [business, assistant] = await Promise.all([deps.business(task.businessId), deps.assistant(task.assistantId)]);
      if (!business || !assistant) return { ok: false, message: "The business or assistant no longer exists." };
      const who = assistant.name ?? "Your assistant";

      switch (proposal.ability) {
        case "take_note": {
          await deps.addNote(assistant, proposal.text);
          return { ok: true, message: "Noted." };
        }
        case "prepare_signature": {
          await deps.notifyOwner({
            businessId: business.id,
            title: "A document is ready for you to sign",
            text: `${who} prepared "${proposal.document}" with ${proposal.counterparty}. Rearvy never signs for you; review and sign it yourself.`,
            key: `sign:${task.id}`,
          });
          return { ok: true, message: "Prepared. The owner has been told to review and sign it; the assistant never signs." };
        }
        case "prepare_payment": {
          await deps.notifyOwner({
            businessId: business.id,
            title: "A payment is ready for you to make",
            text: `${who} prepared a payment of $${proposal.amountUsd.toFixed(2)} to ${proposal.payee} (${proposal.reason}). Rearvy never pays for you; make it yourself.`,
            key: `pay:${task.id}`,
          });
          return { ok: true, message: "Prepared. The owner has been told to review and pay it; the assistant never pays." };
        }
        case "place_call": {
          const result = await requestCall({
            business,
            assistant,
            to: proposal.to,
            purpose: proposal.purpose,
            objective: proposal.objective,
            confidence: callConfidence(level),
            answerUrlFor: deps.answerUrlFor,
            newId: deps.newId,
            now: deps.now,
            services: deps.phoneServices(),
          });
          switch (result.status) {
            case "placed":
              return { ok: true, message: "The call is being placed." };
            case "waiting-for-approval":
              return { ok: true, message: "The call is waiting for the owner's approval on the Phone page." };
            case "refused":
              return { ok: false, message: `Not allowed: ${result.reasons.join(" ")}` };
            case "capped":
              return { ok: false, message: `Stopped by a spending cap (${result.message}).` };
            case "no-number":
              return { ok: false, message: "This assistant has no phone number yet. Assign one on the Phone page." };
            default:
              return { ok: false, message: result.message };
          }
        }
        case "send_text": {
          const result = await requestText({
            business,
            assistant,
            to: proposal.to,
            text: proposal.text,
            purpose: proposal.purpose,
            now: deps.now,
            services: deps.phoneServices(),
          });
          switch (result.status) {
            case "sent":
              return { ok: true, message: "The text was sent." };
            case "refused":
              return { ok: false, message: `Not allowed: ${result.reasons.join(" ")}` };
            case "capped":
              return { ok: false, message: `Stopped by a spending cap (${result.message}).` };
            case "no-number":
              return { ok: false, message: "This assistant has no phone number yet. Assign one on the Phone page." };
            default:
              return { ok: false, message: result.message };
          }
        }
      }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : "The action could not be completed." };
    }
  };
}
