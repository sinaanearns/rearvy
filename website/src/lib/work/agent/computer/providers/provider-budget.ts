import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { utcMonthKey } from "../../agent-config";
import {
  enabledProviders,
  getComputerProvider,
  type ComputerCapability,
  type ComputerProvider,
  type ComputerProviderId,
} from "./provider-registry";

/**
 * Platform-wide accounting of each provider's free monthly seconds. A machine
 * reserves its worst case before it starts and settles to the real time when
 * it stops, the same reserve-then-settle shape as the usage ledger. A missed
 * settlement leaves the reservation counted: an over-count, never a bill.
 */
type Env = Record<string, string | undefined>;

const TRANSACTION_OPTIONS = { maxAttempts: 10 } as const;

export function providerBudgetDocumentId(provider: ComputerProviderId, month: string) {
  return `${provider}__${month}`;
}

function budgetRef(db: Firestore, provider: ComputerProviderId, month: string) {
  return db
    .collection(COLLECTIONS.WORK_COMPUTER_PROVIDER_BUDGET)
    .doc(providerBudgetDocumentId(provider, month));
}

function readCounter(data: Record<string, unknown> | undefined, field: string) {
  const value = data?.[field];
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

export type ProviderBudgetReservation = {
  provider: ComputerProviderId;
  month: string;
  seconds: number;
  /** Set when the provider has no cap and is not counted, so settling it does nothing. */
  untracked?: boolean;
};

/** Reserves `seconds` of the provider's free budget, or returns null when it does not fit. */
export async function reserveProviderSeconds(
  db: Firestore,
  provider: ComputerProvider,
  seconds: number,
  options: { env?: Env; now?: Date | string } = {}
): Promise<ProviderBudgetReservation | null> {
  const env = options.env ?? process.env;
  const month = utcMonthKey(options.now ?? new Date());
  const budget = provider.monthlyFreeSeconds(env);
  const units = Math.max(1, Math.ceil(seconds));
  if (budget !== null && units > budget) return null;
  // Nothing to enforce and nothing worth counting: no database round trips.
  if (budget === null && provider.trackUsage === false) {
    return { provider: provider.id, month, seconds: units, untracked: true };
  }
  const reference = budgetRef(db, provider.id, month);
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    const data = snapshot.data() as Record<string, unknown> | undefined;
    const used = readCounter(data, "used_seconds");
    const reserved = readCounter(data, "reserved_seconds");
    if (budget !== null && used + reserved + units > budget) return null;
    transaction.set(
      reference,
      {
        provider: provider.id,
        month,
        used_seconds: used,
        reserved_seconds: reserved + units,
        updated_at: new Date().toISOString(),
      },
      { merge: true }
    );
    return { provider: provider.id, month, seconds: units };
  }, TRANSACTION_OPTIONS);
}

/** Moves a reservation to used at the real duration (never more than reserved). */
export async function settleProviderSeconds(
  db: Firestore,
  reservation: ProviderBudgetReservation,
  actualSeconds: number
) {
  if (reservation.untracked) return;
  const reference = budgetRef(db, reservation.provider, reservation.month);
  const actual = Math.max(0, Math.min(Math.ceil(actualSeconds), reservation.seconds));
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    const data = snapshot.data() as Record<string, unknown> | undefined;
    transaction.set(
      reference,
      {
        provider: reservation.provider,
        month: reservation.month,
        used_seconds: readCounter(data, "used_seconds") + actual,
        reserved_seconds: Math.max(
          0,
          readCounter(data, "reserved_seconds") - reservation.seconds
        ),
        updated_at: new Date().toISOString(),
      },
      { merge: true }
    );
  }, TRANSACTION_OPTIONS);
}

export type ProviderBudgetStatus = {
  provider: ComputerProviderId;
  label: string;
  budgetSeconds: number | null;
  usedSeconds: number;
  reservedSeconds: number;
  remainingSeconds: number | null;
};

export async function getProviderBudgetStatus(
  db: Firestore,
  capability: ComputerCapability,
  options: { env?: Env; now?: Date | string } = {}
): Promise<ProviderBudgetStatus[]> {
  const env = options.env ?? process.env;
  const month = utcMonthKey(options.now ?? new Date());
  return Promise.all(
    enabledProviders(capability, env).map(async (provider) => {
      const snapshot = await budgetRef(db, provider.id, month).get();
      const data = snapshot.data() as Record<string, unknown> | undefined;
      const usedSeconds = readCounter(data, "used_seconds");
      const reservedSeconds = readCounter(data, "reserved_seconds");
      const budgetSeconds = provider.monthlyFreeSeconds(env);
      return {
        provider: provider.id,
        label: provider.label,
        budgetSeconds,
        usedSeconds,
        reservedSeconds,
        remainingSeconds:
          budgetSeconds === null
            ? null
            : Math.max(0, budgetSeconds - usedSeconds - reservedSeconds),
      };
    })
  );
}

/** True when at least one enabled provider of this kind can fit `seconds` this month. */
export async function hasFreeProviderCapacity(
  db: Firestore,
  capability: ComputerCapability,
  seconds: number,
  options: { env?: Env; now?: Date | string } = {}
) {
  const statuses = await getProviderBudgetStatus(db, capability, options);
  return statuses.some(
    (status) => status.remainingSeconds === null || status.remainingSeconds >= seconds
  );
}

async function countActiveLeases(
  db: Firestore,
  provider: ComputerProviderId,
  nowMs: number
) {
  const snapshot = await db
    .collection(COLLECTIONS.WORK_AGENT_COMPUTER_LEASES)
    .where("provider", "==", provider)
    .get();
  return snapshot.docs.filter((doc) => {
    const expires = doc.data()?.expires_at;
    return typeof expires === "string" && Date.parse(expires) > nowMs;
  }).length;
}

export type ProviderPick = {
  provider: ComputerProvider;
  reservation: ProviderBudgetReservation;
};

/**
 * The first enabled provider with free seconds and a free slot, preferring the
 * one that already holds this owner's saved computer so their files follow
 * them. Null means every free tier is used up for this month.
 */
export async function pickProvider(
  db: Firestore,
  capability: ComputerCapability,
  seconds: number,
  options: { env?: Env; nowMs?: number; preferred?: string | null } = {}
): Promise<ProviderPick | null> {
  const env = options.env ?? process.env;
  const nowMs = options.nowMs ?? Date.now();
  const candidates = enabledProviders(capability, env);
  const preferred = options.preferred ? getComputerProvider(options.preferred) : null;
  const ordered =
    preferred && candidates.some((candidate) => candidate.id === preferred.id)
      ? [preferred, ...candidates.filter((candidate) => candidate.id !== preferred.id)]
      : candidates;

  for (const provider of ordered) {
    const active = await countActiveLeases(db, provider.id, nowMs).catch(() => 0);
    if (active >= provider.maxConcurrent(env)) continue;
    const reservation = await reserveProviderSeconds(db, provider, seconds, {
      env,
      now: new Date(nowMs),
    });
    if (reservation) return { provider, reservation };
  }
  return null;
}
