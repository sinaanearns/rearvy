import type { PhoneCountry } from "./compliance";
import { PhoneProviderError, isE164, type AvailableNumber, type PhoneProvider, type SmsProvider } from "./provider";

/**
 * Plivo REST API client (https://api.plivo.com/v1/Account/{auth_id}/...), with
 * HTTP Basic auth and JSON bodies. Endpoints used, per Plivo's documentation:
 *   GET    PhoneNumber/?country_iso=&type=&pattern=&limit=   search numbers
 *   POST   PhoneNumber/{number}/                              rent a number
 *   DELETE Number/{number}/                                   release a number
 *   POST   Call/                                              place a call
 *   POST   Message/                                           send an SMS (type "sms")
 * Numbers are given to Plivo without the plus sign.
 */

type Fetch = typeof fetch;

export function createPlivoProvider(config: {
  authId: string;
  authToken: string;
  fetch?: Fetch;
  baseUrl?: string;
}): PhoneProvider & SmsProvider {
  const doFetch = config.fetch ?? fetch;
  const base = `${config.baseUrl ?? "https://api.plivo.com"}/v1/Account/${encodeURIComponent(config.authId)}`;
  const authorization = `Basic ${Buffer.from(`${config.authId}:${config.authToken}`).toString("base64")}`;

  async function request(method: string, path: string, body?: unknown): Promise<unknown> {
    const response = await doFetch(`${base}/${path}`, {
      method,
      headers: { Authorization: authorization, "Content-Type": "application/json", Accept: "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (response.status === 204) return null;
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const message =
        typeof payload === "object" && payload !== null && typeof (payload as { error?: unknown }).error === "string"
          ? (payload as { error: string }).error
          : `Plivo request failed (${response.status}).`;
      throw new PhoneProviderError(message, response.status);
    }
    return payload;
  }

  const bare = (number: string) => number.replace(/^\+/, "");

  return {
    async searchNumbers({ country, type, pattern, limit }) {
      const query = new URLSearchParams({ country_iso: country });
      if (type) query.set("type", type);
      if (pattern) query.set("pattern", pattern);
      query.set("limit", String(Math.min(Math.max(limit ?? 10, 1), 20)));
      const payload = (await request("GET", `PhoneNumber/?${query.toString()}`)) as { objects?: unknown[] } | null;
      return (payload?.objects ?? []).flatMap((raw): AvailableNumber[] => {
        const item = raw as Record<string, unknown>;
        if (typeof item.number !== "string") return [];
        return [
          {
            number: `+${item.number}`,
            country: country as PhoneCountry,
            type: (item.sub_type as AvailableNumber["type"]) ?? (item.type as AvailableNumber["type"]) ?? "local",
            monthlyRentalUsd: Number(item.monthly_rental_rate) || 0,
            voiceEnabled: item.voice_enabled === true,
            smsEnabled: item.sms_enabled === true,
            restriction: typeof item.restriction === "string" ? item.restriction : null,
          },
        ];
      });
    },

    async buyNumber({ number, complianceApplicationId }) {
      if (!isE164(number)) throw new PhoneProviderError("Numbers must be in international format, such as +14155559186.", 400);
      await request(
        "POST",
        `PhoneNumber/${encodeURIComponent(bare(number))}/`,
        complianceApplicationId ? { compliance_application_id: complianceApplicationId } : undefined
      );
    },

    async releaseNumber(number) {
      if (!isE164(number)) throw new PhoneProviderError("Numbers must be in international format.", 400);
      await request("DELETE", `Number/${encodeURIComponent(bare(number))}/`);
    },

    async sendSms({ from, to, text }) {
      if (!isE164(from) || !isE164(to)) throw new PhoneProviderError("Both numbers must be in international format.", 400);
      const payload = (await request("POST", "Message/", { src: bare(from), dst: bare(to), text, type: "sms" })) as {
        message_uuid?: unknown;
      } | null;
      const ids = payload?.message_uuid;
      const messageId = Array.isArray(ids) && typeof ids[0] === "string" ? ids[0] : null;
      if (!messageId) throw new PhoneProviderError("The carrier did not confirm the message.", 502, false);
      return { messageId };
    },

    async placeCall({ from, to, answerUrl }) {
      if (!isE164(from) || !isE164(to)) throw new PhoneProviderError("Both numbers must be in international format.", 400);
      const payload = (await request("POST", "Call/", { from, to, answer_url: answerUrl, answer_method: "POST" })) as {
        request_uuid?: unknown;
      } | null;
      const requestId = payload?.request_uuid;
      if (typeof requestId !== "string" || !requestId) throw new PhoneProviderError("The carrier did not confirm the call.", 502, false);
      return { requestId };
    },
  };
}
