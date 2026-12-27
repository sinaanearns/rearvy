/**
 * The homepage trial request: a business name, a business email and a phone
 * number, sent to the Rearvy team. Validation lives here so the form and the
 * API agree on one set of rules.
 */

export type TrialRequest = {
  businessName: string;
  email: string;
  phone: string;
};

export type TrialRequestResult =
  | { ok: true; value: TrialRequest }
  | { ok: false; error: string; field: keyof TrialRequest };

const FREE_MAIL_NOTE = "Enter a valid business email address.";

function clean(value: unknown, max: number) {
  return typeof value === "string"
    ? value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max)
    : "";
}

/** Phone numbers are kept as typed, but must look like one: 7-15 digits, an optional leading +. */
export function normalizePhone(value: string) {
  const digits = value.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return null;
  if (!/^[+\d\s().-]+$/.test(value)) return null;
  return `${value.trim().startsWith("+") ? "+" : ""}${digits}`;
}

export function parseTrialRequest(input: unknown): TrialRequestResult {
  const record = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const businessName = clean(record.businessName, 120);
  const email = clean(record.email, 200).toLowerCase();
  const phoneRaw = clean(record.phone, 40);

  if (businessName.length < 2) return { ok: false, field: "businessName", error: "Enter your business name." };
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]{2,}$/.test(email)) {
    return { ok: false, field: "email", error: FREE_MAIL_NOTE };
  }
  const phone = normalizePhone(phoneRaw);
  if (!phone) return { ok: false, field: "phone", error: "Enter a valid phone number, with country code if outside your region." };
  return { ok: true, value: { businessName, email, phone } };
}

export function buildTrialEmail(request: TrialRequest, sentAt = new Date()) {
  return {
    subject: `Rearvy enterprise trial request: ${request.businessName}`,
    text: [
      "New Rearvy enterprise trial request (homepage poster)",
      "",
      `Business name: ${request.businessName}`,
      `Business email: ${request.email}`,
      `Phone: ${request.phone}`,
      "",
      `Sent at: ${sentAt.toISOString()}`,
    ].join("\n"),
  };
}

/** A small per-address limit so the public form cannot be used to flood the inbox. */
export class TrialRateLimiter {
  private readonly hits = new Map<string, number[]>();
  constructor(private readonly max = 5, private readonly windowMs = 60 * 60_000) {}

  allow(key: string, now = Date.now()) {
    const recent = (this.hits.get(key) ?? []).filter((time) => now - time < this.windowMs);
    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 5_000) {
      for (const [address, times] of this.hits) if (times.every((time) => now - time >= this.windowMs)) this.hits.delete(address);
    }
    return true;
  }
}
