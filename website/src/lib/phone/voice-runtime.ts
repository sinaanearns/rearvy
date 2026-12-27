import { aiCompletionService } from "@/lib/ai/model-router";
import { sendOwnerAlert } from "@/lib/business-accounts/owner-alert-runtime";
import { businessStore } from "@/lib/business-accounts/runtime";
import { adminDb } from "@/lib/firebase/admin";
import { createCallFlow } from "./call-flow";
import { createFirestoreCallStore } from "./call-firestore-store";
import { ModelReplySchema, type Generate } from "./conversation";
import { createFirestoreContactStore } from "./firestore-stores";

/**
 * The language model behind a phone conversation: a fast, low-cost model with a
 * short time limit, because a person is waiting on the line. If it is slow or
 * fails, the conversation ends politely (see conversation.ts), so this never
 * has to retry.
 */
export const generateVoiceReply: Generate = async ({ system, history }) => {
  const transcript = history
    .map((turn) => `${turn.role === "caller" ? "Caller" : "Assistant"}: ${turn.text}`)
    .join("\n");
  const result = await aiCompletionService.generateObject({
    task: "chat_assistant",
    schema: ModelReplySchema,
    system,
    prompt: `${transcript}\n\nWrite the assistant's next reply.`,
    routingMode: "fast",
    maxCostTier: "low",
    timeoutMs: 7_000,
    maxOutputTokens: 160,
    disableProviderReasoning: true,
    cache: false,
  });
  return result.object;
};

/** The conversation flow wired to Firestore, the model, and owner alerts. */
export function createVoiceFlow() {
  return createCallFlow({
    store: createFirestoreCallStore(adminDb),
    contacts: createFirestoreContactStore(adminDb),
    generate: generateVoiceReply,
    notifyOwner: async (state, reason) => {
      const members = await businessStore().listMembers(state.businessId);
      const ownerUid = members.find((member) => member.role === "owner" && member.status === "active")?.uid;
      if (!ownerUid) return;
      await sendOwnerAlert({
        userId: ownerUid,
        title: reason === "wants-human" ? "Someone asked to speak to a person" : "A call needs your attention",
        summary: `${state.direction === "inbound" ? "Call from" : "Call to"} ${state.counterpart}`,
        messageText:
          reason === "wants-human"
            ? `${state.counterpart} asked for a person during a call with your assistant. Please call them back.`
            : `A call with ${state.counterpart} ended early because the assistant had a problem. Please follow up.`,
        severity: "warning",
        source: "phone-call",
        idempotencyKey: `${state.id}:${reason}`,
        // Someone asked for a person: the owner should hear about it on their phone.
        toChannels: true,
      });
    },
  });
}
