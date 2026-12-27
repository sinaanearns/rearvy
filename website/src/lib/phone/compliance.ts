/**
 * Outbound call compliance gate.
 *
 * Decides whether an AI assistant may place a call right now, and what it must
 * do on the call. The defaults are deliberately conservative and are a starting
 * policy, not legal advice: each country's rules should be confirmed with
 * counsel before that country is enabled for real customers.
 *
 * Always true on a call: the assistant says it is an AI, and tells the person
 * when the call is recorded.
 */

export type PhoneCountry = "IN" | "US" | "GB";

export type CallPurpose =
  /** Follow-up with an existing customer about something they asked for. */
  | "service"
  /** Selling or promoting something. The strictest rules apply. */
  | "marketing";

export interface CountryRules {
  name: string;
  /** Earliest and latest local hour (recipient's time) a call may start; end is exclusive. */
  hours: { start: number; end: number };
  /** Name of the national do-not-call register that must be scrubbed for marketing. */
  doNotCallRegister: string;
  notes: string;
}

/** Countries with rules built in. A country not listed here can never be called. */
export const COUNTRY_RULES: Record<PhoneCountry, CountryRules> = {
  IN: {
    name: "India",
    hours: { start: 9, end: 21 },
    doNotCallRegister: "NDNC (TRAI Do Not Disturb)",
    notes: "Marketing calls must also use a registered telemarketer number and honour DND preferences.",
  },
  US: {
    name: "United States",
    hours: { start: 8, end: 21 },
    doNotCallRegister: "National Do Not Call Registry",
    notes: "AI voices count as artificial voices: marketing calls need prior express written consent.",
  },
  GB: {
    name: "United Kingdom",
    hours: { start: 8, end: 21 },
    doNotCallRegister: "TPS / CTPS",
    notes: "Marketing calls need valid consent or a legitimate basis and a check against the TPS.",
  },
};

/** The assistant must be at least this sure of itself to call without asking the owner first. */
export const MIN_AUTONOMOUS_CONFIDENCE = 0.7;

export interface OutboundCallRequest {
  /** ISO country code of the number being called. */
  country: string;
  purpose: CallPurpose;
  /** The recipient's local hour (0-23) and minute at the moment the call would start. */
  recipientLocalHour: number;
  /** True/false once the register was checked; null means it was not checked. */
  onDoNotCallRegister: boolean | null;
  /** The person asked to be called, or agreed to be (recorded with proof). */
  hasConsent: boolean;
  /** The person asked not to be contacted. Refuses every purpose, and nothing can override it. */
  optedOut?: boolean;
  /** Countries the business has switched phone calling on for. */
  enabledCountries: readonly string[];
  /** How sure the assistant is that this call is right, from 0 to 1. */
  confidence: number;
  /** The owner approved this specific call. */
  ownerApproved?: boolean;
  /** The call will be recorded. */
  recording: boolean;
}

export type CallDecision =
  | { allowed: true; mustDisclose: true; recordingNotice: boolean }
  | { allowed: false; reasons: string[]; needsApproval?: false }
  | { allowed: false; needsApproval: true; reasons: string[] };

export function isSupportedCountry(country: string): country is PhoneCountry {
  return Object.prototype.hasOwnProperty.call(COUNTRY_RULES, country);
}

export function evaluateOutboundCall(request: OutboundCallRequest): CallDecision {
  const reasons: string[] = [];
  const country = request.country.toUpperCase();

  if (!isSupportedCountry(country)) {
    return { allowed: false, reasons: [`Calling ${request.country} is not supported yet.`] };
  }
  const rules = COUNTRY_RULES[country];
  if (!request.enabledCountries.map((code) => code.toUpperCase()).includes(country)) {
    reasons.push(`Phone calling is not switched on for ${rules.name} in this business.`);
  }

  if (
    !Number.isInteger(request.recipientLocalHour) ||
    request.recipientLocalHour < rules.hours.start ||
    request.recipientLocalHour >= rules.hours.end
  ) {
    reasons.push(`Calls in ${rules.name} may only start between ${rules.hours.start}:00 and ${rules.hours.end}:00 recipient time.`);
  }

  if (request.optedOut) reasons.push("This person asked not to be contacted. That request must be honoured.");

  if (request.purpose === "marketing") {
    if (!request.hasConsent) reasons.push("Marketing calls need the person's prior consent.");
    if (request.onDoNotCallRegister === null) {
      reasons.push(`The ${rules.doNotCallRegister} has not been checked for this number.`);
    } else if (request.onDoNotCallRegister) {
      reasons.push(`This number is on the ${rules.doNotCallRegister}.`);
    }
  }

  if (reasons.length > 0) return { allowed: false, reasons };

  // Everything lawful is in order; the assistant's own confidence decides whether it may go alone.
  if (!Number.isFinite(request.confidence) || request.confidence < MIN_AUTONOMOUS_CONFIDENCE) {
    if (!request.ownerApproved) {
      return {
        allowed: false,
        needsApproval: true,
        reasons: ["The assistant is not confident enough to place this call without the owner's approval."],
      };
    }
  }

  return { allowed: true, mustDisclose: true, recordingNotice: request.recording };
}

/** The opening line every call starts with. Never skipped, whatever else the call is for. */
export function disclosureScript(input: { assistantName: string | null; businessName: string; recording: boolean }): string {
  const who = input.assistantName ? `${input.assistantName}, an AI assistant` : "an AI assistant";
  const recording = input.recording ? " This call is being recorded." : "";
  return `Hello, this is ${who} calling on behalf of ${input.businessName}.${recording}`;
}
