import { isScreenReadIntent } from "@/lib/screen-intent";
import { isPointingActionRequest } from "@/lib/voice/pointer-intent";
import { isActionableCard, type NotchCard } from "./notch-cards";

/**
 * Two small, deterministic intent checks for the notch. Neither calls a model:
 * the first lets the user answer a card out loud ("send it"), the second tells
 * Maria the user is pointing at something on screen.
 */

export type CardVoiceCommand =
  | { type: "confirm"; cardId: string }
  | { type: "dismiss" };

function normalize(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[^a-z0-9' ]+/g, " ")
    .replace(/\bmaria\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const POLITE = "(?:(?:ok|okay|yes|yeah|yep|sure|please|alright|perfect|great|looks good|that looks good|all good) )*";
const SEND_COMMAND = new RegExp(
  `^${POLITE}(?:go ahead and |just )?send(?: it| that| this)?(?: the)?(?: (?:email|mail|message))?(?: now| out)?(?: please)?$`
);
const CONFIRM_COMMAND = new RegExp(
  `^${POLITE}(?:go ahead and |just )?(?:confirm|create|book|schedule|add|approve|post|do)(?: it| that| this| the event| the meeting| the invite)?(?: now)?(?: please)?$`
);
const BARE_YES = /^(?:yes|yeah|yep|sure|ok|okay|go ahead|looks good|that works|do it|sounds good)(?: please)?$/;
const DISMISS_COMMAND =
  /^(?:no )?(?:cancel|discard|never ?mind|forget it|scratch that|dismiss|close|don't send|do not send|don't do it|stop)(?: it| that| this)?(?: please)?$/;

/**
 * Reads a spoken reply against the cards on screen. Sending an email needs the
 * word "send": a bare "yes" never sends one, because the user may be answering
 * something else. A bare "yes" can confirm a calendar event or an approval, but
 * only when exactly one of those is waiting.
 */
export function matchCardVoiceCommand(
  spoken: string,
  cards: readonly NotchCard[]
): CardVoiceCommand | null {
  // "Add that" refers to the pointed item, even with a proposal on screen.
  // Keep explicit "add it", "confirm" and "create it" as card replies.
  if (isPointingActionRequest(spoken)) return null;
  const text = normalize(spoken);
  if (!text || text.length > 60) return null;

  const pending = cards.filter(isActionableCard);
  if (pending.length === 0) return null;

  if (DISMISS_COMMAND.test(text)) return { type: "dismiss" };

  if (SEND_COMMAND.test(text)) {
    const emails = pending.filter((card) => card.kind === "email-compose" && card.canSend);
    return emails.length === 1 ? { type: "confirm", cardId: emails[0].id } : null;
  }

  if (CONFIRM_COMMAND.test(text) || BARE_YES.test(text)) {
    const others = pending.filter((card) => card.kind !== "email-compose");
    return others.length === 1 ? { type: "confirm", cardId: others[0].id } : null;
  }

  return null;
}

const POINTING_PHRASES: RegExp[] = [
  // "this person", "that email", "these rows", ...
  /\b(?:this|that|these|those)\s+(?:person|guy|girl|woman|man|name|profile|email|message|link|file|page|image|photo|picture|button|word|text|number|code|error|item|one|thing|company|product|contact|row|line|paragraph|section|invoice|document|post|tweet|video|listing|ad|chart|table|screen|window|tab|app|field|form|menu|icon|sentence)s?\b/,
  // "open this", "reply to this", "who is this", "what's that"
  // "find that PDF" and "check that" are left out: they name something to look
  // for, not something under the cursor.
  /\b(?:reply to|respond to|open|read|summari[sz]e|translate|explain|forward|click|press|select|fix|correct|rewrite|describe|identify|look up)\s+(?:this|that|these|those|it here)\b/,
  // Adverbs are allowed: "what exactly is this", "who even is that".
  /\b(?:who|what)(?:\s+(?:exactly|actually|precisely|really|even|the heck|on earth))?(?:'s| is| are)(?:\s+(?:exactly|actually|precisely|really|even|the heck|on earth))?\s+(?:this|that|these|those)\b/,
  /\bwhat(?:\s+(?:exactly|actually|precisely|really|even|the heck|on earth))? does (?:this|that)(?:\s+(?:exactly|actually|precisely|really|even|the heck|on earth))? (?:mean|say|do)\b/,
  // the cursor itself
  /\b(?:under|at|near|where)\s+(?:my|the)\s+(?:cursor|mouse|pointer)\b/,
  /\b(?:my|the)\s+(?:cursor|mouse|pointer)\s+(?:is|'s)\b/,
  /\bpointing\s+(?:at|to|on)\b/,
  /\bpoint(?:ed)?\s+(?:at|to)\b/,
];

/**
 * True when the request leans on what is under the user's cursor. Maria then
 * captures the screen with the cursor marked. A request that merely mentions
 * a thing ("email David about the deck") does not match, so ordinary requests
 * never attach a screenshot.
 */
export function isPointingRequest(spoken: string): boolean {
  if (isPointingActionRequest(spoken)) return true;
  const text = spoken
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  if (!text || text.length > 400) return false;
  // "send this email" names the message being written, not something on screen.
  const withoutAuthoring = text.replace(
    /\b(?:send|write|draft|compose|create|make|prepare|type)\s+(?:this|that)\s+(?:email|message|text|note|post|tweet|line|sentence|paragraph)\b/g,
    " "
  );
  return POINTING_PHRASES.some((pattern) => pattern.test(withoutAuthoring));
}

// Verbs that mean "do something with it". Those need tools and approvals, so they
// keep going through the regular chat instead of a one-shot screen answer.
const SCREEN_ACTION_WORDS =
  /\b(?:send|e-?mail|reply|respond|forward|schedule|book|create|add|remind|save|delete|remove|open|click|press|type|post|buy|pay|order|write|draft|compose|call|message|share|download|upload|fix|correct|rewrite|set|change|update|move|copy|paste|export)\b/;
const SCREEN_QUESTION_WORDS =
  /\b(?:analy[sz]e|analysis|describe|what|which|who|why|how|where|read|explain|summari[sz]e|translate|tell me|look|see|says?|show|identify|mean|is this|does this)\b/;

// Clicky-style "show me where": the user wants Maria to find something on the
// screen and point at it. Each phrase names a place, a control or a procedure
// on screen, so an ordinary "how do I bake bread" never captures the display.
const GUIDANCE_PHRASES: RegExp[] = [
  /\bwhere(?:'s| is| are| can i find| do i find| do i click| do i tap| do i press| do i go| should i click)\b.*\b(?:button|menu|icon|option|setting|settings|tab|link|field|toolbar|sidebar|panel|dialog|page|screen|here)\b/,
  /\bwhere (?:do|should|can) i (?:click|tap|press)\b/,
  /\bshow me where\b/,
  /\b(?:point|show|walk) me (?:to|through|how to (?:find|get to|do))\b/,
  /\bpoint (?:it |that |this )?out\b/,
  /\bwalk me through (?:this|that|the|it)\b/,
  /\bwhich (?:button|menu|icon|option|setting|tab|link|field)\b/,
  /\bhow (?:do|can) i (?:find|get to|get back to|access|turn (?:on|off)) (?:the|this|that|my)\b.*\b(?:button|menu|icon|option|setting|settings|tab|link|field|toolbar|sidebar|panel|page|screen)\b/,
];

/** "Where's the export button?" / "walk me through this": answer with the pointer. */
export function isGuidanceRequest(spoken: string): boolean {
  const text = spoken
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  if (!text || text.length > 300) return false;
  return GUIDANCE_PHRASES.some((pattern) => pattern.test(text));
}

/**
 * "from my screen", "on my screen", "look at my screen": the user says the
 * answer is on the display even when the verb is an action ("change the model
 * ...") that would otherwise take the chat route with no picture. Maria then
 * attaches one screenshot so she is never reduced to saying she cannot see.
 */
export function referencesScreen(spoken: string): boolean {
  const text = spoken.normalize("NFKC").toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
  if (!text || text.length > 400) return false;
  return /\b(?:from|on|in|at|using|off|see|check|read|look at|looking at|watch|watching) (?:my|the|this|your) (?:current )?(?:screen|display|monitor|desktop)\b/.test(text);
}

/**
 * True when the user only wants something about the screen explained or read
 * out. Maria then answers straight from a screenshot in her notch and creates
 * no chat. "Take a screenshot" alone, or anything that acts on what is seen,
 * is not a question and takes the chat route.
 */
export function isScreenQuestion(spoken: string): boolean {
  const text = spoken
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  if (!text || text.length > 500) return false;
  // "Where is the export button?" is a question even though it names a click.
  if (isGuidanceRequest(spoken)) return true;
  if (isPointingActionRequest(spoken) || SCREEN_ACTION_WORDS.test(text)) return false;
  if (!isPointingRequest(text) && !isScreenReadIntent(text)) return false;
  return SCREEN_QUESTION_WORDS.test(text);
}

const ACTIVITY_REQUEST_PATTERNS: RegExp[] = [
  /\b(?:show|open|see|view|pull up|display|bring up) (?:me )?(?:my |your |the )?(?:ai |maria's |rearvy's )?(?:activity|history)(?: panel| log| list)?$/,
  /\b(?:show|open|see|view|pull up|display|bring up) (?:me )?what (?:you|maria|rearvy) (?:did|have done|ve done)\b/,
  /^(?:what did you do|what have you done|what have you been doing)\b/,
  /\bwhat (?:did|have) you (?:do|done) (?:today|so far|for me|lately|recently)\b/,
];

/** "Show me what you did": opens the activity panel instead of asking the chat. */
export function isActivityPanelRequest(spoken: string): boolean {
  const text = spoken
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[?.!,]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text || text.length > 120) return false;
  return ACTIVITY_REQUEST_PATTERNS.some((pattern) => pattern.test(text));
}
