import type { PhoneCountry } from "./compliance";

/**
 * Estimated cost of an AI phone call, used to charge the spend guard before a
 * call is placed. These are list prices (Plivo carrier-only, plus our own
 * speech, model and voice costs) and are estimates: the real bill comes from the
 * provider, and the rates here should be reviewed when prices change.
 */

/** Carrier cost per minute for an outbound call, in USD. India's ₹0.38/min is about $0.0045. */
export const CARRIER_USD_PER_MINUTE: Record<PhoneCountry, number> = {
  IN: 0.0045,
  US: 0.0115,
  GB: 0.0115,
};

/** Speech-to-text, model and text-to-speech running the conversation, per minute. */
export const VOICE_LOOP_USD_PER_MINUTE = 0.03;

/** Monthly rental for one number, in USD. */
export const NUMBER_USD_PER_MONTH: Record<PhoneCountry, number> = {
  IN: 2.3,
  US: 0.5,
  GB: 0.5,
};

/** Calls are billed in whole minutes by most carriers, so a partial minute counts as a full one. */
export function billableMinutes(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.ceil(seconds / 60);
}

export function estimateCallCostUsd(country: PhoneCountry, minutes: number): number {
  const total = Math.max(0, minutes) * (CARRIER_USD_PER_MINUTE[country] + VOICE_LOOP_USD_PER_MINUTE);
  return Math.round(total * 1e4) / 1e4;
}

/** What the guard is asked to approve before a call: its estimated cost, minutes and one outbound call. */
export function callSpendRequest(country: PhoneCountry, expectedMinutes: number) {
  const minutes = Math.max(1, Math.ceil(expectedMinutes));
  return {
    usd: estimateCallCostUsd(country, minutes),
    resources: { phone_minutes: minutes, outbound_calls: 1 },
  };
}
