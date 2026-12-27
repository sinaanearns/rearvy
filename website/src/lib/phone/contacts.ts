import { isE164 } from "./provider";

/**
 * Who a business may call. Consent is something a business records with its
 * source; an opt-out is something a person says, and it always wins: it blocks
 * calls immediately and makes any earlier consent void. Neither is ever
 * inferred, and an unknown number has no consent.
 */

export const CONSENT_SOURCES = ["asked-to-be-called", "signed-form", "web-form", "existing-customer-request"] as const;
export type ConsentSource = (typeof CONSENT_SOURCES)[number];

export interface ConsentRecord {
  businessId: string;
  /** E.164. Together with the business, this is the record's identity. */
  number: string;
  source: ConsentSource;
  /** Where the proof is kept (a form ID, ticket or message), so the consent can be shown later. */
  evidence: string;
  recordedAt: string;
  recordedBy: string;
}

export interface OptOutRecord {
  businessId: string;
  number: string;
  /** How they asked: on a call, by message, by email... */
  channel: string;
  recordedAt: string;
}

export interface ContactStore {
  getConsent(businessId: string, number: string): Promise<ConsentRecord | null>;
  saveConsent(record: ConsentRecord): Promise<void>;
  getOptOut(businessId: string, number: string): Promise<OptOutRecord | null>;
  saveOptOut(record: OptOutRecord): Promise<void>;
}

/** A national do-not-call register lookup. null means it could not be checked. */
export interface DoNotCallRegister {
  check(number: string, country: string): Promise<boolean | null>;
}

export class ContactError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ContactError";
  }
}

export function createContacts(deps: { store: ContactStore; register?: DoNotCallRegister; now?: () => Date }) {
  const clock = () => (deps.now ? deps.now() : new Date());

  return {
    async recordConsent(input: {
      businessId: string;
      number: unknown;
      source: unknown;
      evidence: unknown;
      recordedBy: string;
    }): Promise<ConsentRecord> {
      if (!isE164(input.number)) throw new ContactError("Enter the number in international format, such as +919876543210.");
      if (!(CONSENT_SOURCES as readonly string[]).includes(String(input.source))) {
        throw new ContactError("Say how the person agreed to be called.");
      }
      const evidence = typeof input.evidence === "string" ? input.evidence.trim() : "";
      if (evidence.length < 3 || evidence.length > 300) {
        throw new ContactError("Note where the proof of consent is kept (3 to 300 characters).");
      }
      // Someone who opted out cannot be consented back in by a business; they must ask again.
      if (await deps.store.getOptOut(input.businessId, input.number)) {
        throw new ContactError("This person asked not to be called. Their request must be honoured.");
      }
      const record: ConsentRecord = {
        businessId: input.businessId,
        number: input.number,
        source: input.source as ConsentSource,
        evidence,
        recordedAt: clock().toISOString(),
        recordedBy: input.recordedBy,
      };
      await deps.store.saveConsent(record);
      return record;
    },

    /** Always accepted, takes effect at once, and cannot be undone by the business. */
    async recordOptOut(input: { businessId: string; number: unknown; channel: string }): Promise<OptOutRecord> {
      if (!isE164(input.number)) throw new ContactError("Enter the number in international format.");
      const existing = await deps.store.getOptOut(input.businessId, input.number);
      if (existing) return existing;
      const record: OptOutRecord = {
        businessId: input.businessId,
        number: input.number,
        channel: input.channel.slice(0, 40),
        recordedAt: clock().toISOString(),
      };
      await deps.store.saveOptOut(record);
      return record;
    },

    /**
     * The two facts the compliance gate needs about a number. A business opt-out
     * counts as being on the do-not-call list; an unchecked national register is
     * reported as unchecked, which the gate treats as a no for marketing.
     */
    async checksFor(input: { businessId: string; number: string; country: string }): Promise<{
      hasConsent: boolean;
      onDoNotCallRegister: boolean | null;
      /** The person asked not to be contacted. Blocks every kind of contact, not only marketing. */
      optedOut: boolean;
    }> {
      const [consent, optOut] = await Promise.all([
        deps.store.getConsent(input.businessId, input.number),
        deps.store.getOptOut(input.businessId, input.number),
      ]);
      if (optOut) return { hasConsent: false, onDoNotCallRegister: true, optedOut: true };

      let onRegister: boolean | null = null;
      if (deps.register) {
        try {
          onRegister = await deps.register.check(input.number, input.country);
        } catch {
          onRegister = null;
        }
      }
      return { hasConsent: consent !== null, onDoNotCallRegister: onRegister, optedOut: false };
    },
  };
}

export type Contacts = ReturnType<typeof createContacts>;
