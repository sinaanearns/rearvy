import {
  DAILY_RESOURCES,
  dayKey,
  evaluateSpend,
  monthKey,
  type CapDecision,
  type CapResource,
  type CapSet,
  type SpendRequest,
  type Usage,
} from "./caps";

/**
 * Spend metering. Every paid action asks the guard first; the guard checks the
 * caps and records the spend in one atomic step, so two actions racing for the
 * last of a cap cannot both get through.
 */

export interface UsageTotals {
  usd: number;
  resources: Partial<Record<CapResource, number>>;
}

/** One business's usage for one month, as stored. */
export interface UsageDocument {
  /** Whole-business monthly totals. */
  business: UsageTotals;
  /** Monthly totals per assistant. */
  assistants: Record<string, UsageTotals>;
  /** Daily resources (such as outbound calls), keyed by UTC day. */
  days: Record<string, { business: Partial<Record<CapResource, number>>; assistants: Record<string, Partial<Record<CapResource, number>>> }>;
}

export const emptyUsage = (): UsageDocument => ({ business: { usd: 0, resources: {} }, assistants: {}, days: {} });

/** What the store runs inside its transaction: look at usage, return the amounts to add, or null to refuse. */
export type ReserveDecision = (usage: UsageDocument) => SpendRequest | null;

export interface UsageStore {
  read(businessId: string, month: string): Promise<UsageDocument>;
  /** Atomically applies `decide`'s answer: adds the returned spend to the business and assistant totals. */
  reserve(input: {
    businessId: string;
    month: string;
    day: string;
    assistantId: string | null;
    decide: ReserveDecision;
  }): Promise<boolean>;
}

/** Adds `request` into a usage document in place. Shared by every store so they cannot disagree. */
export function applySpend(document: UsageDocument, request: SpendRequest, day: string, assistantId: string | null): void {
  const bump = (totals: UsageTotals) => {
    totals.usd = Math.round((totals.usd + request.usd) * 1e6) / 1e6;
    for (const [key, amount] of Object.entries(request.resources ?? {}) as [CapResource, number][]) {
      if (DAILY_RESOURCES.has(key)) continue;
      totals.resources[key] = (totals.resources[key] ?? 0) + amount;
    }
  };
  bump(document.business);
  if (assistantId) bump((document.assistants[assistantId] ??= { usd: 0, resources: {} }));

  const today = (document.days[day] ??= { business: {}, assistants: {} });
  for (const [key, amount] of Object.entries(request.resources ?? {}) as [CapResource, number][]) {
    if (!DAILY_RESOURCES.has(key)) continue;
    today.business[key] = (today.business[key] ?? 0) + amount;
    if (assistantId) {
      const mine = (today.assistants[assistantId] ??= {});
      mine[key] = (mine[key] ?? 0) + amount;
    }
  }
}

/** Reads one scope's usage as the cap rules expect it: monthly totals plus today's daily counts. */
export function scopeUsage(document: UsageDocument, day: string, assistantId: string | null): { business: Usage; assistant: Usage | null } {
  const today = document.days[day];
  const merge = (totals: UsageTotals, daily: Partial<Record<CapResource, number>> | undefined): Usage => ({
    usd: totals.usd,
    resources: { ...totals.resources, ...(daily ?? {}) },
  });
  return {
    business: merge(document.business, today?.business),
    assistant: assistantId
      ? merge(document.assistants[assistantId] ?? { usd: 0, resources: {} }, today?.assistants[assistantId])
      : null,
  };
}

export type SpendOutcome =
  | { allowed: true; level: "ok" | "warn"; warnings: string[] }
  | { allowed: false; level: "blocked"; blockedBy: string };

export function createSpendGuard(deps: { store: UsageStore; now?: () => Date }) {
  const clock = () => (deps.now ? deps.now() : new Date());

  return {
    /**
     * Checks the request against the business and (optionally) assistant caps
     * and, if allowed, records it. A refusal records nothing.
     */
    async tryRecord(input: {
      businessId: string;
      assistantId: string | null;
      request: SpendRequest;
      ceilingUsd: number;
      businessCaps: CapSet | undefined;
      assistantCaps?: CapSet | null;
    }): Promise<SpendOutcome> {
      const now = clock();
      const month = monthKey(now);
      const day = dayKey(now);
      let decision: CapDecision | null = null;

      const applied = await deps.store.reserve({
        businessId: input.businessId,
        month,
        day,
        assistantId: input.assistantId,
        decide: (usage) => {
          const scoped = scopeUsage(usage, day, input.assistantId);
          decision = evaluateSpend({
            request: input.request,
            ceilingUsd: input.ceilingUsd,
            business: { caps: input.businessCaps ?? { monthlyUsd: null, resources: {} }, usage: scoped.business },
            assistant: scoped.assistant
              ? { caps: input.assistantCaps ?? null, usage: scoped.assistant }
              : null,
          });
          return decision.allowed ? input.request : null;
        },
      });

      const final = decision as CapDecision | null;
      if (!final) return { allowed: false, level: "blocked", blockedBy: "Spend could not be checked." };
      if (!final.allowed || !applied) {
        return final.allowed
          ? { allowed: false, level: "blocked", blockedBy: "Spend could not be recorded." }
          : final;
      }
      return final;
    },

    /** This month's totals, for showing the owner what has been spent. */
    async usageThisMonth(businessId: string): Promise<UsageDocument> {
      return deps.store.read(businessId, monthKey(clock()));
    },
  };
}

export type SpendGuard = ReturnType<typeof createSpendGuard>;
