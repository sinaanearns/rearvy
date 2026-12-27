import type { AssistantRecord } from "../business-accounts/assistants";
import type { BusinessRecord } from "../business-accounts/service";
import type { CallPurpose } from "./compliance";
import type { Contacts } from "./contacts";
import type { Numbers } from "./numbers";
import { countryFromE164, isE164 } from "./provider";
import type { createSmsService } from "./sms";
import { strictestRecipientHour } from "./time";

/**
 * Asks an assistant to send a text, end to end: its number, the compliance gate
 * (country, hours, consent, opt-outs, campaign registration) and the spending
 * caps. Shared by the assistant's own work and anything else that sends texts.
 */

export type RequestTextResult =
  | { status: "sent"; messageId: string }
  | { status: "refused"; reasons: string[] }
  | { status: "capped"; message: string }
  | { status: "no-number" }
  | { status: "unsupported"; message: string }
  | { status: "failed"; message: string; retryable: boolean };

export async function requestText(input: {
  business: Pick<BusinessRecord, "id" | "name" | "platformCeilingUsdMonthly" | "caps" | "phoneCountries" | "smsCampaignRegistered">;
  assistant: Pick<AssistantRecord, "id">;
  to: unknown;
  text: string;
  purpose: CallPurpose;
  now?: () => Date;
  services: { sms: ReturnType<typeof createSmsService>; numbers: Numbers; contacts: Contacts };
}): Promise<RequestTextResult> {
  if (!isE164(input.to)) return { status: "unsupported", message: "The number must be in international format, such as +14155551234." };
  const country = countryFromE164(input.to);
  if (!country) return { status: "unsupported", message: "Texting this country is not supported yet." };

  const { sms, numbers, contacts } = input.services;
  const number = await numbers.numberFor(input.business.id, input.assistant.id);
  if (!number) return { status: "no-number" };

  const now = input.now ? input.now() : new Date();
  const checks = await contacts.checksFor({ businessId: input.business.id, number: input.to, country });
  const result = await sms.send({
    business: {
      id: input.business.id,
      name: input.business.name,
      platformCeilingUsdMonthly: input.business.platformCeilingUsdMonthly,
      caps: input.business.caps,
    },
    assistantId: input.assistant.id,
    from: number.number,
    to: input.to,
    text: input.text,
    purpose: input.purpose,
    enabledCountries: input.business.phoneCountries ?? [],
    recipientLocalHour: strictestRecipientHour(country, now),
    campaignRegistered: input.business.smsCampaignRegistered === true,
    ...checks,
  });
  if (result.status === "sent") return { status: "sent", messageId: result.messageId };
  if (result.status === "refused") return { status: "refused", reasons: result.reasons };
  if (result.status === "capped") return { status: "capped", message: result.blockedBy };
  return { status: "failed", message: result.message, retryable: result.retryable };
}
