import { createContacts, type ContactStore } from "./contacts";
import {
  nextTurn,
  openingStep,
  type ConversationState,
  type Generate,
  type Step,
} from "./conversation";
import { countryFromE164 } from "./provider";
import type { PhoneCountry } from "./compliance";

/**
 * Runs a phone conversation against storage. The routes translate Plivo's
 * requests into these calls and the returned step into XML; everything that
 * decides what happens lives here, where it can be tested.
 */

export interface CallStore {
  get(id: string): Promise<ConversationState | null>;
  save(state: ConversationState): Promise<void>;
  /** A business's recent conversations, newest first. */
  listRecent(businessId: string, limit: number): Promise<ConversationState[]>;
  /** Deletes conversations that started before the cutoff. Returns how many. */
  deleteStartedBefore(cutoff: Date): Promise<number>;
}

/** How long transcripts are kept. They hold personal conversation, so they are not kept long. */
export const TRANSCRIPT_RETENTION_DAYS = 7;

const normalize = (value: string) => (value.startsWith("+") ? value : `+${value}`);

export interface FlowResult {
  state: ConversationState;
  step: Step;
}

export function createCallFlow(deps: {
  store: CallStore;
  contacts: ContactStore;
  generate: Generate;
  now?: () => Date;
  /** Tells the business that a caller asked for a person, or that a call needs attention. Never allowed to break a call. */
  notifyOwner?: (state: ConversationState, reason: "wants-human" | "error") => Promise<void>;
}) {
  const clock = () => (deps.now ? deps.now() : new Date());
  const contacts = createContacts({ store: deps.contacts, now: clock });

  const hangup = (say: string): Step => ({ action: "hangup", say });

  /** Whatever ended the call, act on it once: honour an opt-out, ask the business to follow up. */
  async function afterEnd(state: ConversationState): Promise<void> {
    if (state.status !== "ended") return;
    if (state.optedOut) {
      // Recorded for the person who answered, whichever direction the call went.
      await contacts.recordOptOut({ businessId: state.businessId, number: state.counterpart, channel: "phone call" });
    }
    if (state.needsCallback && deps.notifyOwner) {
      try {
        await deps.notifyOwner(state, state.endReason === "error" ? "error" : "wants-human");
      } catch {
        // An alert that fails must never break the call.
      }
    }
  }

  return {
    /**
     * Outbound call answered. Checks it is the call we placed (right number, not
     * already started), then opens with the disclosure.
     */
    async answerOutbound(input: { id: string; calledNumber: string }): Promise<FlowResult> {
      const state = await deps.store.get(input.id);
      if (!state || state.direction !== "outbound") return { state: state as never, step: hangup("Sorry, this call cannot be completed. Goodbye.") };
      if (state.status !== "active" || state.turns.length > 0) {
        return { state, step: hangup("Goodbye.") };
      }
      // A call to a different number than the one we were authorised to call must never talk.
      if (normalize(input.calledNumber) !== state.counterpart) {
        return { state, step: hangup("Goodbye.") };
      }
      const step = openingStep(state);
      const started: ConversationState = {
        ...state,
        startedAt: clock().toISOString(),
        turns: [{ role: "assistant", text: step.say }],
      };
      await deps.store.save(started);
      return { state: started, step };
    },

    /** The person spoke (or was silent). Advances the conversation and persists it. */
    async turn(input: { id: string; speech: string }): Promise<FlowResult> {
      const state = await deps.store.get(input.id);
      if (!state) return { state: state as never, step: hangup("Sorry, we got disconnected. Goodbye.") };
      if (state.status === "ended") return { state, step: hangup("Goodbye.") };

      const result = await nextTurn({ state, callerSpeech: input.speech, now: clock(), generate: deps.generate });
      await deps.store.save(result.state);
      await afterEnd(result.state);
      return result;
    },

    /**
     * Someone called a business number. The business and assistant are looked up
     * by the caller of this function from the number that was dialled.
     */
    async answerInbound(input: {
      id: string;
      business: { id: string; name: string };
      assistant: { id: string; name: string | null };
      from: string;
      recording: boolean;
    }): Promise<FlowResult> {
      const counterpart = normalize(input.from);
      const country: PhoneCountry = countryFromE164(counterpart) ?? "US";
      const state: ConversationState = {
        id: input.id,
        businessId: input.business.id,
        businessName: input.business.name,
        assistantId: input.assistant.id,
        assistantName: input.assistant.name,
        direction: "inbound",
        country,
        counterpart,
        objective: "",
        recording: input.recording,
        startedAt: clock().toISOString(),
        turns: [],
        silences: 0,
        status: "active",
        endReason: null,
        needsCallback: false,
        optedOut: false,
      };
      const step = openingStep(state);
      const started = { ...state, turns: [{ role: "assistant" as const, text: step.say }] };
      await deps.store.save(started);
      return { state: started, step };
    },

    /** Removes old transcripts. Run from the daily job. */
    async prune(): Promise<number> {
      const cutoff = new Date(clock().getTime() - TRANSCRIPT_RETENTION_DAYS * 86_400_000);
      return deps.store.deleteStartedBefore(cutoff);
    },
  };
}

export type CallFlow = ReturnType<typeof createCallFlow>;
