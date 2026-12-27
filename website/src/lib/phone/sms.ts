import { normalizeBusinessId } from "../business-accounts/ids";
import type { CapSet, SpendRequest } from "../business-accounts/caps";
import { COUNTRY_RULES, type CallPurpose } from "./compliance";
import { createContacts, type ContactStore } from "./contacts";
import { PhoneProviderError, countryFromE164, isE164, type SmsProvider } from "./provider";
import type { PhoneSpendGuard } from "./service";

/**
 * Text messages. Same principles as calls: only countries with rules and enabled
 * for the business, only inside the recipient's hours, marketing only with
 * consent and a clean do-not-call check, and anyone who texts STOP is never
 * contacted again, by text or by call.
 *
 * India is not offered: Plivo no longer supports domestic India SMS (messages
 * to India would travel over international routes), so India texting needs an
 * Indian carrier first.
 */

export const SMS_COUNTRIES = ["US", "GB"] as const;
export type SmsCountry = (typeof SMS_COUNTRIES)[number];

export const MAX_SMS_CHARACTERS = 1_600;
/** Appended to every marketing text, as the law in these countries requires an easy way to stop. */
export const OPT_OUT_FOOTER = " Reply STOP to opt out.";

/** Estimated cost of one text segment in USD (a conservative flat rate; the real bill comes from the carrier). */
export const SMS_USD_PER_SEGMENT = 0.01;

const STOP_WORDS = new Set(["stop", "stopall", "unsubscribe", "cancel", "end", "quit", "optout", "opt-out"]);
const HELP_WORDS = new Set(["help", "info"]);

export function isSmsCountry(country: string): country is SmsCountry {
  return (SMS_COUNTRIES as readonly string[]).includes(country);
}

/** GSM-7 text fits 160 characters a segment (153 when joined); anything else is Unicode at 70 (67 joined). */
export function smsSegments(text: string): number {
  if (text.length === 0) return 0;
  const gsm = /^[ -~\n\r£¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ!"#¤%&'()*+,\-./0-9:;<=>?¡A-ZÄÖÑÜ§¿a-zäöñüà]*$/.test(text);
  const single = gsm ? 160 : 70;
  const joined = gsm ? 153 : 67;
  return text.length <= single ? 1 : Math.ceil(text.length / joined);
}

export function smsSpendRequest(text: string): SpendRequest {
  const segments = smsSegments(text);
  return { usd: Math.round(segments * SMS_USD_PER_SEGMENT * 1e4) / 1e4, resources: { sms_count: segments } };
}

export type SmsDecision = { allowed: true; text: string } | { allowed: false; reasons: string[] };

export function evaluateOutboundSms(input: {
  country: string;
  purpose: CallPurpose;
  text: string;
  recipientLocalHour: number;
  enabledCountries: readonly string[];
  hasConsent: boolean;
  onDoNotCallRegister: boolean | null;
  optedOut?: boolean;
  /** US only: the business's messaging campaign is registered with the carriers. */
  campaignRegistered: boolean;
}): SmsDecision {
  const country = input.country.toUpperCase();
  const reasons: string[] = [];

  if (!isSmsCountry(country)) {
    return { allowed: false, reasons: [`Texting ${input.country} is not supported yet.`] };
  }
  const rules = COUNTRY_RULES[country];
  if (!input.enabledCountries.map((code) => code.toUpperCase()).includes(country)) {
    reasons.push(`Phone messaging is not switched on for ${rules.name} in this business.`);
  }
  if (country === "US" && !input.campaignRegistered) {
    reasons.push("US business texting needs a registered messaging campaign (10DLC) first.");
  }
  if (!Number.isInteger(input.recipientLocalHour) || input.recipientLocalHour < rules.hours.start || input.recipientLocalHour >= rules.hours.end) {
    reasons.push(`Texts in ${rules.name} may only be sent between ${rules.hours.start}:00 and ${rules.hours.end}:00 recipient time.`);
  }
  if (input.optedOut) reasons.push("This person asked not to be contacted. That request must be honoured.");
  if (input.purpose === "marketing") {
    if (!input.hasConsent) reasons.push("Marketing texts need the person's prior consent.");
    if (input.onDoNotCallRegister === null) reasons.push(`The ${rules.doNotCallRegister} has not been checked for this number.`);
    else if (input.onDoNotCallRegister) reasons.push(`This number is on the ${rules.doNotCallRegister}.`);
  }

  const body = input.text.trim();
  if (body.length === 0) reasons.push("The message is empty.");

  const text = input.purpose === "marketing" && !/\bstop\b/i.test(body) ? `${body}${OPT_OUT_FOOTER}` : body;
  if (text.length > MAX_SMS_CHARACTERS) reasons.push(`The message is longer than ${MAX_SMS_CHARACTERS} characters.`);

  return reasons.length > 0 ? { allowed: false, reasons } : { allowed: true, text };
}

export interface OutboundSmsInput {
  business: { id: string; name: string; platformCeilingUsdMonthly: number; caps?: CapSet };
  assistantId: string;
  from: string;
  to: string;
  text: string;
  purpose: CallPurpose;
  enabledCountries: readonly string[];
  recipientLocalHour: number;
  onDoNotCallRegister: boolean | null;
  hasConsent: boolean;
  optedOut?: boolean;
  campaignRegistered: boolean;
}

export type OutboundSmsResult =
  | { status: "sent"; messageId: string; segments: number }
  | { status: "refused"; reasons: string[] }
  | { status: "capped"; blockedBy: string }
  | { status: "failed"; message: string; retryable: boolean };

type Audit = (event: { action: string; resourceId: string; metadata?: Record<string, unknown> }) => Promise<void>;

export function createSmsService(deps: { provider: SmsProvider; spend: PhoneSpendGuard; audit: Audit }) {
  return {
    /** Sends a text: compliance first, then the spending caps, then the carrier (refunded if it fails). Never throws. */
    async send(input: OutboundSmsInput): Promise<OutboundSmsResult> {
      if (!isE164(input.to) || !isE164(input.from)) {
        return { status: "refused", reasons: ["Both numbers must be in international format."] };
      }
      const country = countryFromE164(input.to);
      if (!country) return { status: "refused", reasons: ["Texting this country is not supported yet."] };

      const decision = evaluateOutboundSms({ ...input, country });
      if (!decision.allowed) {
        await deps.audit({
          action: "sms.refused",
          resourceId: input.assistantId,
          metadata: { businessId: input.business.id, country, reasons: decision.reasons },
        });
        return { status: "refused", reasons: decision.reasons };
      }

      const request = smsSpendRequest(decision.text);
      const charge = await deps.spend.tryRecord({
        businessId: input.business.id,
        assistantId: input.assistantId,
        request,
        ceilingUsd: input.business.platformCeilingUsdMonthly,
        businessCaps: input.business.caps,
      });
      if (!charge.allowed) {
        await deps.audit({ action: "sms.capped", resourceId: input.assistantId, metadata: { businessId: input.business.id } });
        return { status: "capped", blockedBy: charge.blockedBy };
      }

      try {
        const sent = await deps.provider.sendSms({ from: input.from, to: input.to, text: decision.text });
        await deps.audit({
          action: "sms.sent",
          resourceId: input.assistantId,
          metadata: { businessId: input.business.id, country, purpose: input.purpose, messageId: sent.messageId },
        });
        return { status: "sent", messageId: sent.messageId, segments: request.resources?.sms_count ?? 1 };
      } catch (error) {
        await deps.spend
          .tryRecord({
            businessId: input.business.id,
            assistantId: input.assistantId,
            request: { usd: -request.usd, resources: { sms_count: -(request.resources?.sms_count ?? 0) } },
            ceilingUsd: input.business.platformCeilingUsdMonthly,
            businessCaps: input.business.caps,
          })
          .catch(() => undefined);
        const message = error instanceof Error ? error.message : "The message could not be sent.";
        const retryable = error instanceof PhoneProviderError ? !error.permanent : true;
        await deps.audit({ action: "sms.failed", resourceId: input.assistantId, metadata: { businessId: input.business.id, message } });
        return { status: "failed", message, retryable };
      }
    },
  };
}

/**
 * What to do with a text someone sent to a business number. STOP (and its
 * synonyms) opts the sender out of all contact at once and confirms it; HELP
 * explains who is texting and how to stop; anything else is left for the
 * assistant. There is deliberately no way for a text to opt someone back in.
 */
export async function handleInboundSms(input: {
  store: ContactStore;
  businessId: string;
  businessName: string;
  from: string;
  body: string;
  now?: () => Date;
}): Promise<{ kind: "opt-out" | "help" | "message"; reply: string | null }> {
  const word = input.body.trim().toLowerCase().replace(/[.!\s]+$/g, "");
  if (STOP_WORDS.has(word)) {
    if (isE164(input.from)) {
      await createContacts({ store: input.store, now: input.now }).recordOptOut({
        businessId: normalizeBusinessId(input.businessId),
        number: input.from,
        channel: "sms",
      });
    }
    return {
      kind: "opt-out",
      reply: `You have been unsubscribed from ${input.businessName}. You will not receive any more messages or calls from us.`,
    };
  }
  if (HELP_WORDS.has(word)) {
    return {
      kind: "help",
      reply: `${input.businessName} uses an AI assistant to contact you. Reply STOP at any time to opt out of all messages and calls.`,
    };
  }
  return { kind: "message", reply: null };
}
