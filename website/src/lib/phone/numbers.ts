import { monthKey } from "../business-accounts/caps";
import { normalizeBusinessId } from "../business-accounts/ids";
import { NUMBER_USD_PER_MONTH } from "./cost";
import { isSupportedCountry } from "./compliance";
import { PhoneProviderError, countryFromE164, isE164, type PhoneProvider } from "./provider";
import type { PhoneSpendGuard } from "./service";
import type { CapSet, SpendRequest } from "../business-accounts/caps";

/**
 * Phone numbers a business owns. A number is rented through the carrier, charged
 * to the business's spending caps, and can be assigned to one assistant. A
 * business can only rent numbers in countries the platform admin has enabled
 * for it, which is where each country's legal review is recorded.
 */

export interface OwnedNumber {
  /** E.164. A number belongs to exactly one business at a time. */
  number: string;
  businessId: string;
  country: string;
  assistantId: string | null;
  status: "active" | "released";
  monthlyUsd: number;
  rentedAt: string;
  releasedAt: string | null;
  /** India numbers need an accepted carrier compliance application. */
  complianceApplicationId: string | null;
  /** The last month (UTC, "2026-10") whose rental has been charged. */
  chargedThrough: string;
  /** True when this month's rental could not be charged (a cap was reached). An unpaid number cannot be used for calls. */
  unpaid?: boolean;
}

export interface NumberStore {
  get(number: string): Promise<OwnedNumber | null>;
  listByBusiness(businessId: string): Promise<OwnedNumber[]>;
  /** Every active number, for the monthly renewal pass. */
  listActive(): Promise<OwnedNumber[]>;
  save(record: OwnedNumber): Promise<void>;
}

export class NumbersError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = "NumbersError";
  }
}

export interface PhoneBusiness {
  id: string;
  platformCeilingUsdMonthly: number;
  caps?: CapSet;
  /** Countries the platform admin enabled phone calling for. */
  phoneCountries?: readonly string[];
}

type Audit = (event: { action: string; resourceId: string; metadata?: Record<string, unknown> }) => Promise<void>;

export function createNumbers(deps: {
  provider: PhoneProvider;
  store: NumberStore;
  spend: PhoneSpendGuard;
  audit: Audit;
  now?: () => Date;
}) {
  const clock = () => (deps.now ? deps.now() : new Date());

  function negate(request: SpendRequest): SpendRequest {
    return { usd: -request.usd, resources: {} };
  }

  return {
    /**
     * Rents a number for the business: country must be enabled for it, the number
     * must be free, the rental is charged against the caps first, and the charge
     * is refunded if the carrier refuses.
     */
    async rent(input: {
      business: PhoneBusiness;
      number: unknown;
      assistantId?: string | null;
      complianceApplicationId?: string | null;
    }): Promise<OwnedNumber> {
      if (!isE164(input.number)) throw new NumbersError("Enter the number in international format, such as +919876543210.");
      const number = input.number;
      const country = countryFromE164(number);
      if (!country || !isSupportedCountry(country)) throw new NumbersError("Numbers in this country are not supported yet.");
      if (!input.business.phoneCountries?.includes(country)) {
        throw new NumbersError("Phone calling has not been enabled for this country on your account. Contact Rearvy.", 403);
      }
      const existing = await deps.store.get(number);
      if (existing && existing.status === "active") throw new NumbersError("This number is already in use.", 409);

      const monthlyUsd = NUMBER_USD_PER_MONTH[country];
      const request: SpendRequest = { usd: monthlyUsd, resources: {} };
      const charge = await deps.spend.tryRecord({
        businessId: input.business.id,
        assistantId: null,
        request,
        ceilingUsd: input.business.platformCeilingUsdMonthly,
        businessCaps: input.business.caps,
      });
      if (!charge.allowed) throw new NumbersError(charge.blockedBy, 402);

      try {
        await deps.provider.buyNumber({
          number,
          complianceApplicationId: input.complianceApplicationId ?? undefined,
        });
      } catch (error) {
        await deps.spend
          .tryRecord({
            businessId: input.business.id,
            assistantId: null,
            request: negate(request),
            ceilingUsd: input.business.platformCeilingUsdMonthly,
            businessCaps: input.business.caps,
          })
          .catch(() => undefined);
        if (error instanceof PhoneProviderError) throw new NumbersError(error.message, error.permanent ? 400 : 502);
        throw error;
      }

      const record: OwnedNumber = {
        number,
        businessId: input.business.id,
        country,
        assistantId: input.assistantId ?? null,
        status: "active",
        monthlyUsd,
        rentedAt: clock().toISOString(),
        releasedAt: null,
        complianceApplicationId: input.complianceApplicationId ?? null,
        chargedThrough: monthKey(clock()),
      };
      await deps.store.save(record);
      await deps.audit({ action: "number.rent", resourceId: number, metadata: { businessId: input.business.id, country } });
      return record;
    },

    /** Gives the number back to the carrier. Another business's number looks like it does not exist. */
    async release(input: { businessId: string; number: unknown }): Promise<OwnedNumber> {
      const businessId = normalizeBusinessId(input.businessId);
      const record = isE164(input.number) ? await deps.store.get(input.number) : null;
      if (!record || record.businessId !== businessId || record.status !== "active") {
        throw new NumbersError("Number not found.", 404);
      }
      try {
        await deps.provider.releaseNumber(record.number);
      } catch (error) {
        if (error instanceof PhoneProviderError) throw new NumbersError(error.message, error.permanent ? 400 : 502);
        throw error;
      }
      const released: OwnedNumber = { ...record, status: "released", assistantId: null, releasedAt: clock().toISOString() };
      await deps.store.save(released);
      await deps.audit({ action: "number.release", resourceId: record.number, metadata: { businessId } });
      return released;
    },

    /** Assigns an active number to one assistant (or frees it with null). An assistant has at most one number. */
    async assign(input: { businessId: string; number: unknown; assistantId: string | null }): Promise<OwnedNumber> {
      const businessId = normalizeBusinessId(input.businessId);
      const record = isE164(input.number) ? await deps.store.get(input.number) : null;
      if (!record || record.businessId !== businessId || record.status !== "active") {
        throw new NumbersError("Number not found.", 404);
      }
      if (input.assistantId) {
        const others = (await deps.store.listByBusiness(businessId)).filter(
          (candidate) => candidate.status === "active" && candidate.assistantId === input.assistantId && candidate.number !== record.number
        );
        if (others.length > 0) throw new NumbersError("This assistant already has a number. Release or reassign it first.", 409);
      }
      const updated: OwnedNumber = { ...record, assistantId: input.assistantId };
      await deps.store.save(updated);
      await deps.audit({ action: "number.assign", resourceId: record.number, metadata: { businessId, assistantId: input.assistantId } });
      return updated;
    },

    async list(businessId: string): Promise<OwnedNumber[]> {
      return (await deps.store.listByBusiness(normalizeBusinessId(businessId))).filter((record) => record.status === "active");
    },

    /** The number an assistant calls from, if it has one. */
    async numberFor(businessId: string, assistantId: string): Promise<OwnedNumber | null> {
      const owned = await deps.store.listByBusiness(normalizeBusinessId(businessId));
      // A number whose rental could not be paid is not usable until it is.
      return owned.find((record) => record.status === "active" && !record.unpaid && record.assistantId === assistantId) ?? null;
    },

    /**
     * Monthly pass: charges this month's rental for every active number that has
     * not been charged yet. A number the business cannot afford this month is
     * marked unpaid (and unusable) rather than released, and is picked up again
     * on the next pass once there is room under the cap. The owner is alerted by
     * the spend guard when a cap is hit.
     */
    async renewMonthly(input: {
      businessFor: (businessId: string) => Promise<PhoneBusiness | null>;
    }): Promise<{ charged: number; unpaid: number; skipped: number }> {
      const month = monthKey(clock());
      const report = { charged: 0, unpaid: 0, skipped: 0 };
      for (const record of await deps.store.listActive()) {
        if (record.chargedThrough >= month) {
          report.skipped += 1;
          continue;
        }
        const business = await input.businessFor(record.businessId);
        if (!business) {
          report.skipped += 1;
          continue;
        }
        const charge = await deps.spend.tryRecord({
          businessId: business.id,
          assistantId: null,
          request: { usd: record.monthlyUsd, resources: {} },
          ceilingUsd: business.platformCeilingUsdMonthly,
          businessCaps: business.caps,
        });
        if (charge.allowed) {
          await deps.store.save({ ...record, chargedThrough: month, unpaid: false });
          report.charged += 1;
        } else {
          if (!record.unpaid) await deps.store.save({ ...record, unpaid: true });
          report.unpaid += 1;
          await deps.audit({
            action: "number.unpaid",
            resourceId: record.number,
            metadata: { businessId: record.businessId, month },
          });
        }
      }
      return report;
    },
  };
}

export type Numbers = ReturnType<typeof createNumbers>;
