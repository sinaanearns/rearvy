import { z } from "zod";

import type { PhoneCountry } from "./compliance";

/**
 * The turn-by-turn phone conversation. The carrier listens to the person and
 * sends us what they said; we decide what to say next and send it back. Some
 * things are fixed in code and never left to the language model:
 *  - the call always opens by saying it is an AI;
 *  - asked whether it is a person or a robot, it says it is an AI;
 *  - "stop calling me" ends the call and records an opt-out at once;
 *  - a request for a human becomes a callback request, not a pretence;
 *  - length, silence and turn limits end the call politely.
 * The model only writes the in-between replies.
 */

export const MAX_TURNS = 14;
export const MAX_CALL_MS = 6 * 60_000;
export const MAX_SILENCES = 2;
const MAX_REPLY_CHARACTERS = 420;

export type CallDirection = "outbound" | "inbound";
export type CallEndReason =
  | "completed"
  | "opted-out"
  | "wants-human"
  | "silence"
  | "limit"
  | "error";

export interface ConversationTurn {
  role: "assistant" | "caller";
  text: string;
}

export interface ConversationState {
  /** Our own ID for this call, carried in the webhook URLs. */
  id: string;
  businessId: string;
  businessName: string;
  assistantId: string;
  assistantName: string | null;
  direction: CallDirection;
  country: PhoneCountry;
  /** The other party's number, E.164. */
  counterpart: string;
  /** What an outbound call is for, in the business's own words. Empty for inbound. */
  objective: string;
  recording: boolean;
  startedAt: string;
  turns: ConversationTurn[];
  silences: number;
  status: "active" | "ended";
  endReason: CallEndReason | null;
  /** Set when the caller asked for a person: the business should follow up. */
  needsCallback: boolean;
  /** Set when the caller asked not to be contacted again. */
  optedOut: boolean;
}

export type Step =
  | { action: "listen"; say: string }
  | { action: "hangup"; say: string };

export const ModelReplySchema = z.object({
  reply: z.string().min(1).max(MAX_REPLY_CHARACTERS),
  /** True when the conversation has reached its natural end. */
  endCall: z.boolean().default(false),
});

export type Generate = (input: {
  system: string;
  history: ConversationTurn[];
  state: ConversationState;
}) => Promise<unknown>;

const OPT_OUT = /\b(stop calling|don'?t call|do not call|never call|remove (me|my number)|take me off|unsubscribe|no more calls|stop contacting)\b/i;
const WANTS_HUMAN =
  /\b((speak|talk) (to|with)|(transfer|connect|put) me (to|with|through to)|get me|i (want|need|would like)) (a |an |some)?(real |live |actual )?(person|human|someone|agent|representative|manager)\b/i;
const IS_THIS_AI = /\b(are you|is this|am i (talking|speaking) (to|with)) (a |an )?(real |actual )?(person|human|robot|bot|machine|ai|computer|recording)\b|\bis (this|that) (a )?(robot|bot|recording|ai)\b/i;

export function disclosureLine(state: Pick<ConversationState, "assistantName" | "businessName" | "recording" | "direction">): string {
  const who = state.assistantName ? `${state.assistantName}, an AI assistant` : "an AI assistant";
  const recording = state.recording ? " This call is being recorded." : "";
  return state.direction === "outbound"
    ? `Hello, this is ${who} calling on behalf of ${state.businessName}.${recording}`
    : `Hello, you have reached ${state.businessName}. This is ${who}.${recording}`;
}

/** The first thing said on the call: always the disclosure, then why we are calling or how we can help. */
export function openingStep(state: ConversationState): Step {
  const purpose =
    state.direction === "outbound"
      ? state.objective
        ? ` I am calling about ${state.objective}. Is now a good time to talk?`
        : " Is now a good time to talk?"
      : " How can I help you today?";
  return { action: "listen", say: `${disclosureLine(state)}${purpose}` };
}

export function systemPrompt(state: ConversationState): string {
  const goal =
    state.direction === "outbound"
      ? `You are calling on behalf of ${state.businessName}. The purpose of the call: ${state.objective || "a courtesy follow-up"}.`
      : `A person has called ${state.businessName}. Find out what they need and help if you can.`;
  return [
    `You are ${state.assistantName ?? "the assistant"}, an AI assistant for ${state.businessName}, speaking on a phone call.`,
    goal,
    "You have already said you are an AI. Never claim to be a human.",
    "Speak in short, natural sentences, one or two at a time, as you would on the phone. No lists, no markdown, no URLs.",
    "Only say things you are sure about. If you do not know, say you will have someone from the business follow up.",
    "Never ask for passwords, card numbers, or other secrets. Never promise prices, discounts or legal or medical advice.",
    "If the conversation has reached its natural end, say a brief goodbye and set endCall to true.",
    'Reply as JSON: {"reply": string, "endCall": boolean}.',
  ].join("\n");
}

function endedState(state: ConversationState, reason: CallEndReason, extra: Partial<ConversationState> = {}): ConversationState {
  return { ...state, status: "ended", endReason: reason, ...extra };
}

function say(state: ConversationState, text: string, role: ConversationTurn["role"] = "assistant"): ConversationState {
  return { ...state, turns: [...state.turns, { role, text }] };
}

/**
 * Advances the call by one turn. Returns the new state and what to do next. It
 * never throws: any failure ends the call politely.
 */
export async function nextTurn(input: {
  state: ConversationState;
  /** What the person said, or an empty string for silence. */
  callerSpeech: string;
  now: Date;
  generate: Generate;
}): Promise<{ state: ConversationState; step: Step }> {
  let state = input.state;
  const speech = input.callerSpeech.trim();

  if (state.status === "ended") return { state, step: { action: "hangup", say: "Goodbye." } };

  if (!speech) {
    state = { ...state, silences: state.silences + 1 };
    if (state.silences >= MAX_SILENCES) {
      const text = "I am not hearing anything, so I will let you go. Goodbye.";
      return { state: endedState(say(state, text), "silence"), step: { action: "hangup", say: text } };
    }
    const text = "Sorry, I did not catch that. Could you say that again?";
    return { state: say(state, text), step: { action: "listen", say: text } };
  }

  state = say({ ...state, silences: 0 }, speech, "caller");

  // The person's wishes come first, before any model is involved.
  if (OPT_OUT.test(speech)) {
    const text = "Understood. I will make sure you are not contacted again. Goodbye.";
    return { state: endedState(say(state, text), "opted-out", { optedOut: true }), step: { action: "hangup", say: text } };
  }
  if (WANTS_HUMAN.test(speech)) {
    const text = `Of course. I will ask someone from ${state.businessName} to call you back. Thank you, goodbye.`;
    return { state: endedState(say(state, text), "wants-human", { needsCallback: true }), step: { action: "hangup", say: text } };
  }

  const elapsed = input.now.getTime() - Date.parse(state.startedAt);
  const assistantTurns = state.turns.filter((turn) => turn.role === "assistant").length;
  if (assistantTurns >= MAX_TURNS || elapsed >= MAX_CALL_MS) {
    const text = `I will not keep you any longer. Someone from ${state.businessName} can follow up if needed. Goodbye.`;
    return { state: endedState(say(state, text), "limit"), step: { action: "hangup", say: text } };
  }

  // Asked whether it is a person: always the plain truth, in code.
  const honesty = IS_THIS_AI.test(speech)
    ? `Yes, I am an AI assistant for ${state.businessName}, not a person. `
    : "";

  let reply: z.infer<typeof ModelReplySchema>;
  try {
    const raw = await input.generate({ system: systemPrompt(state), history: state.turns, state });
    const parsed = ModelReplySchema.safeParse(raw);
    if (!parsed.success) throw new Error("invalid reply");
    reply = parsed.data;
  } catch {
    const text = `${honesty}I am sorry, I am having trouble right now. Someone from ${state.businessName} will follow up. Goodbye.`;
    return { state: endedState(say(state, text), "error", { needsCallback: true }), step: { action: "hangup", say: text } };
  }

  const text = `${honesty}${cleanSpoken(reply.reply)}`.trim();
  const next = say(state, text);
  return reply.endCall
    ? { state: endedState(next, "completed"), step: { action: "hangup", say: text } }
    : { state: next, step: { action: "listen", say: text } };
}

/** Keeps a model reply safe to read aloud: no markup, no links, bounded length. */
export function cleanSpoken(text: string): string {
  return text
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/[*_`#>\[\]{}]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_REPLY_CHARACTERS);
}

// ---- Plivo XML --------------------------------------------------------------

const LANGUAGE: Record<PhoneCountry, string> = { IN: "en-IN", US: "en-US", GB: "en-GB" };

function escapeXml(value: string): string {
  return value.replace(/[<>&"']/g, (char) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[char] ?? char);
}

/** Plivo XML for a step: say it and listen for the answer, or say it and hang up. */
export function stepToXml(step: Step, options: { country: PhoneCountry; actionUrl: string }): string {
  const language = LANGUAGE[options.country];
  const speak = `<Speak language="${language}">${escapeXml(step.say)}</Speak>`;
  if (step.action === "hangup") return `<?xml version="1.0" encoding="UTF-8"?><Response>${speak}<Hangup/></Response>`;
  return (
    `<?xml version="1.0" encoding="UTF-8"?><Response>` +
    `<GetInput action="${escapeXml(options.actionUrl)}" method="POST" inputType="speech" language="${language}" ` +
    `speechModel="phone_call" executionTimeout="12" speechEndTimeout="auto" retries="1" redirect="true" log="false">${speak}</GetInput>` +
    // If nothing is heard at all, Plivo continues here, so the call ends instead of hanging in silence.
    `<Redirect method="POST">${escapeXml(options.actionUrl)}</Redirect></Response>`
  );
}
