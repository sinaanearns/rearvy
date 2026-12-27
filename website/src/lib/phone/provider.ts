import type { PhoneCountry } from "./compliance";

/**
 * The phone carrier behind one interface, so the assistant logic never knows
 * which carrier is in use. Plivo is the first implementation; Exotel or another
 * carrier can be added without touching callers.
 */

export interface AvailableNumber {
  /** E.164 with a leading plus, e.g. +14155559186. */
  number: string;
  country: PhoneCountry;
  type: "local" | "mobile" | "tollfree" | "national" | "fixed";
  monthlyRentalUsd: number;
  voiceEnabled: boolean;
  smsEnabled: boolean;
  /** Set when the carrier needs paperwork before the number is usable (India KYC, address proof). */
  restriction: string | null;
}

export interface PlacedCall {
  /** The carrier's ID for the call, used to follow up on it. */
  requestId: string;
}

export class PhoneProviderError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** True when the request itself was wrong and retrying will not help. */
    readonly permanent = status >= 400 && status < 500 && status !== 429
  ) {
    super(message);
    this.name = "PhoneProviderError";
  }
}

export interface PhoneProvider {
  searchNumbers(input: { country: PhoneCountry; type?: AvailableNumber["type"]; pattern?: string; limit?: number }): Promise<AvailableNumber[]>;
  /** Rents a number. For India the carrier requires an accepted compliance application. */
  buyNumber(input: { number: string; complianceApplicationId?: string }): Promise<void>;
  releaseNumber(number: string): Promise<void>;
  placeCall(input: { from: string; to: string; answerUrl: string }): Promise<PlacedCall>;
}

/** Sending text messages. Separate from calling so a carrier can offer one without the other. */
export interface SmsProvider {
  sendSms(input: { from: string; to: string; text: string }): Promise<{ messageId: string }>;
}

const E164 = /^\+[1-9]\d{6,14}$/;

export function isE164(value: unknown): value is string {
  return typeof value === "string" && E164.test(value);
}

/** Calling-code prefixes for the countries with built-in rules. */
const CALLING_CODES: Array<{ prefix: string; country: PhoneCountry }> = [
  { prefix: "+91", country: "IN" },
  { prefix: "+44", country: "GB" },
  // +1 is shared with Canada and the Caribbean; the rules here are the US ones, so
  // treat +1 as US and let the business enable it knowingly.
  { prefix: "+1", country: "US" },
];

export function countryFromE164(number: string): PhoneCountry | null {
  if (!isE164(number)) return null;
  return CALLING_CODES.find((entry) => number.startsWith(entry.prefix))?.country ?? null;
}
