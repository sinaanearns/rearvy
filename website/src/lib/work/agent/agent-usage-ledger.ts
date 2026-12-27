import { createHash } from "node:crypto";
import type { Firestore, Transaction } from "firebase-admin/firestore";

import { safeDocId } from "@/lib/firebase/doc-utils";
import { COLLECTIONS } from "@/lib/firebase/schema";
import {
  AGENT_USAGE_KINDS,
  allowanceForKind,
  estimateAgentUsageCents,
  getAgentPlatformConfig,
  nextUtcMonthStart,
  utcMonthKey,
  type AgentAllowance,
  type AgentPlatformConfig,
  type AgentUsageKind,
} from "./agent-config";
import {
  AgentLimitError,
  describeUsageKind,
  formatResetDate,
} from "./agent-errors";

/**
 * Transactional, idempotent accounting of sponsored agent usage.
 *
 * Usage is reserved before the work starts, against two ceilings in the same
 * transaction: the user's monthly allowance and the platform-wide sponsored
 * ceiling. A reservation is keyed, so a retry or duplicate delivery of the same
 * key returns the original outcome instead of charging twice.
 *
 * Lifecycle: `reserved` (counted) -> `committed` (the provider was called; the
 * charge stands) or `released` (it never was; the charge is refunded). Only a
 * `reserved` entry can be released, so a spent run can never be refunded.
 *
 * Every counter is derived from these transactions and nothing is decremented
 * elsewhere. A crash between reserving and settling leaves the charge in place,
 * which errs toward over-counting: the safe side for a spending ceiling.
 */

export type AgentReservationStatus = "reserved" | "committed" | "released";
export type AgentReservationSubjectKind = "cycle" | "plan" | "session";

export type AgentUsageReservation = {
  user_id: string;
  key: string;
  month: string;
  kind: AgentUsageKind;
  units: number;
  cents: number;
  status: AgentReservationStatus;
  subject_kind: AgentReservationSubjectKind;
  subject_id: string;
  created_at: string;
  updated_at: string;
  settled_at: string | null;
};

type UsageCounters = Record<AgentUsageKind, number>;

export type AgentUsageDocument = {
  user_id: string;
  month: string;
  used: UsageCounters;
  reserved_cents: number;
  created_at: string;
  updated_at: string;
};

export type AgentPlatformUsageDocument = {
  month: string;
  reserved_cents: number;
  reservation_count: number;
  updated_at: string;
};

export type ReserveAgentUsageRequest = {
  userId: string;
  /** Idempotency key. The same key always yields the same reservation. */
  key: string;
  kind: AgentUsageKind;
  units: number;
  allowance: AgentAllowance;
  subject: { kind: AgentReservationSubjectKind; id: string };
  now?: string;
  config?: AgentPlatformConfig;
};

export type ReserveAgentUsageOutcome =
  | {
      status: "granted";
      /** True when this key had already been reserved. */
      reused: boolean;
      reservation: AgentUsageReservation;
    }
  | { status: "denied"; error: AgentLimitError };

export type SettleAgentUsageRequest = {
  userId: string;
  key: string;
  outcome: "commit" | "release";
  /**
   * For a commit: units actually used, never above what was reserved. The
   * difference is refunded. Omit to keep the reserved amount.
   */
  actualUnits?: number;
  now?: string;
  config?: AgentPlatformConfig;
};

export type SettleAgentUsageOutcome =
  | { status: "committed" | "released"; changed: boolean }
  | { status: "missing" }
  | { status: "refused"; reason: string };

function emptyCounters(): UsageCounters {
  return { background_run: 0, browser_seconds: 0, coding_seconds: 0 };
}

function isoNow(value?: string) {
  const date = value ? new Date(value) : new Date();
  if (!Number.isFinite(date.getTime())) {
    throw new RangeError("Usage timestamp is invalid.");
  }
  return date.toISOString();
}

export function agentUsageDocumentId(userId: string, month: string) {
  return `${safeDocId(userId)}__${month}`;
}

export function agentReservationDocumentId(userId: string, key: string) {
  return `reservation_${createHash("sha256")
    .update(userId, "utf8")
    .update("\n", "utf8")
    .update(key, "utf8")
    .digest("hex")}`;
}

function counters(value: unknown): UsageCounters {
  const result = emptyCounters();
  if (!value || typeof value !== "object") return result;
  for (const kind of AGENT_USAGE_KINDS) {
    const stored = (value as Record<string, unknown>)[kind];
    if (typeof stored === "number" && Number.isFinite(stored) && stored > 0) {
      result[kind] = Math.floor(stored);
    }
  }
  return result;
}

function wholeNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;
}

function refs(db: Firestore, userId: string, month: string, key: string) {
  return {
    reservation: db
      .collection(COLLECTIONS.WORK_AGENT_USAGE_RESERVATIONS)
      .doc(agentReservationDocumentId(userId, key)),
    user: db
      .collection(COLLECTIONS.WORK_AGENT_USAGE)
      .doc(agentUsageDocumentId(userId, month)),
    platform: db.collection(COLLECTIONS.WORK_PLATFORM_USAGE).doc(month),
  };
}

function parseReservation(
  data: Record<string, unknown> | undefined
): AgentUsageReservation | null {
  if (!data) return null;
  const status = data.status;
  if (status !== "reserved" && status !== "committed" && status !== "released") {
    return null;
  }
  if (
    typeof data.user_id !== "string" ||
    typeof data.key !== "string" ||
    typeof data.month !== "string" ||
    !AGENT_USAGE_KINDS.includes(data.kind as AgentUsageKind)
  ) {
    return null;
  }
  return {
    user_id: data.user_id,
    key: data.key,
    month: data.month,
    kind: data.kind as AgentUsageKind,
    units: wholeNumber(data.units),
    cents: wholeNumber(data.cents),
    status,
    subject_kind:
      data.subject_kind === "plan" || data.subject_kind === "session"
        ? data.subject_kind
        : "cycle",
    subject_id: typeof data.subject_id === "string" ? data.subject_id : "",
    created_at: typeof data.created_at === "string" ? data.created_at : "",
    updated_at: typeof data.updated_at === "string" ? data.updated_at : "",
    settled_at: typeof data.settled_at === "string" ? data.settled_at : null,
  };
}

export type StagedReservation = {
  outcome: ReserveAgentUsageOutcome;
  /**
   * Queues the writes on the transaction. Call it only after every read the
   * transaction needs has been issued, and only when the outcome was granted
   * and not reused; it is a no-op otherwise.
   */
  apply: () => void;
};

/**
 * The reads and decision half of a reservation, for a caller that has to make
 * it atomic with its own writes (the cycle claim does). Firestore requires all
 * reads before any write, hence the split from `apply`.
 */
export async function stageAgentUsageReservation(
  transaction: Transaction,
  db: Firestore,
  request: ReserveAgentUsageRequest
): Promise<StagedReservation> {
  const now = isoNow(request.now);
  const config = request.config ?? getAgentPlatformConfig();
  const month = utcMonthKey(now);
  if (!request.key || request.key.length > 300) {
    throw new RangeError("A usage reservation needs a key of 1-300 characters.");
  }
  if (!Number.isSafeInteger(request.units) || request.units < 1) {
    throw new RangeError("A usage reservation needs at least one unit.");
  }
  const cents = estimateAgentUsageCents(request.kind, request.units, config.unitCosts);
  const { reservation: reservationRef, user: userRef, platform: platformRef } =
    refs(db, request.userId, month, request.key);

  const [reservationSnapshot, userSnapshot, platformSnapshot] = await Promise.all([
    transaction.get(reservationRef),
    transaction.get(userRef),
    transaction.get(platformRef),
  ]);

  const existing = parseReservation(reservationSnapshot.data());
  if (reservationSnapshot.exists) {
    if (!existing || existing.user_id !== request.userId) {
      // A record we cannot vouch for is never treated as a free pass.
      return {
        outcome: {
          status: "denied",
          error: new AgentLimitError(
            "entitlement_unavailable",
            "Usage accounting could not be verified, so no new work was started."
          ),
        },
        apply: () => undefined,
      };
    }
    return {
      outcome: { status: "granted", reused: true, reservation: existing },
      apply: () => undefined,
    };
  }

  const userData = userSnapshot.data();
  const used = counters(userData?.used);
  const limit = allowanceForKind(request.allowance, request.kind);
  if (used[request.kind] + request.units > limit) {
    const resetsAt = nextUtcMonthStart(now);
    return {
      outcome: {
        status: "denied",
        error: new AgentLimitError(
          "monthly_limit",
          `You have used your monthly ${describeUsageKind(request.kind)}. They reset on ${formatResetDate(resetsAt)}. You can still review, pause, export, or reset your agent.`,
          {
            kind: request.kind,
            resetsAt,
            limit,
            used: used[request.kind],
          }
        ),
      },
      apply: () => undefined,
    };
  }

  const platformData = platformSnapshot.data();
  const platformCents = wholeNumber(platformData?.reserved_cents);
  if (platformCents + cents > config.ceilingCents) {
    return {
      outcome: {
        status: "denied",
        error: new AgentLimitError(
          "platform_ceiling",
          "Rearvy's shared free-beta budget for this month is used up, so new agent work is paused for everyone until it resets. You can still review, pause, export, or reset your agent.",
          { kind: request.kind, resetsAt: nextUtcMonthStart(now) }
        ),
      },
      apply: () => undefined,
    };
  }

  const reservation: AgentUsageReservation = {
    user_id: request.userId,
    key: request.key,
    month,
    kind: request.kind,
    units: request.units,
    cents,
    status: "reserved",
    subject_kind: request.subject.kind,
    subject_id: request.subject.id.slice(0, 300),
    created_at: now,
    updated_at: now,
    settled_at: null,
  };

  return {
    outcome: { status: "granted", reused: false, reservation },
    apply: () => {
      transaction.set(reservationRef, reservation);
      transaction.set(userRef, {
        user_id: request.userId,
        month,
        used: { ...used, [request.kind]: used[request.kind] + request.units },
        reserved_cents: wholeNumber(userData?.reserved_cents) + cents,
        created_at:
          typeof userData?.created_at === "string" ? userData.created_at : now,
        updated_at: now,
      } satisfies AgentUsageDocument);
      transaction.set(platformRef, {
        month,
        reserved_cents: platformCents + cents,
        reservation_count: wholeNumber(platformData?.reservation_count) + 1,
        updated_at: now,
      } satisfies AgentPlatformUsageDocument);
    },
  };
}

export type StagedSettlement = {
  outcome: SettleAgentUsageOutcome;
  apply: () => void;
};

/** The reads and decision half of a settlement; see `stageAgentUsageReservation`. */
export async function stageAgentUsageSettlement(
  transaction: Transaction,
  db: Firestore,
  request: SettleAgentUsageRequest
): Promise<StagedSettlement> {
  const now = isoNow(request.now);
  const config = request.config ?? getAgentPlatformConfig();
  const reservationRef = db
    .collection(COLLECTIONS.WORK_AGENT_USAGE_RESERVATIONS)
    .doc(agentReservationDocumentId(request.userId, request.key));
  const reservationSnapshot = await transaction.get(reservationRef);
  const reservation = parseReservation(reservationSnapshot.data());
  const noop = (outcome: SettleAgentUsageOutcome): StagedSettlement => ({
    outcome,
    apply: () => undefined,
  });

  if (!reservationSnapshot.exists || !reservation) return noop({ status: "missing" });
  if (reservation.user_id !== request.userId) return noop({ status: "missing" });

  if (request.outcome === "release") {
    if (reservation.status === "released") {
      return noop({ status: "released", changed: false });
    }
    if (reservation.status === "committed") {
      return noop({
        status: "refused",
        reason: "The provider was already called, so this usage cannot be refunded.",
      });
    }
  } else if (reservation.status === "committed") {
    return noop({ status: "committed", changed: false });
  } else if (reservation.status === "released") {
    return noop({
      status: "refused",
      reason: "This reservation was already refunded.",
    });
  }

  const finalUnits =
    request.outcome === "release"
      ? 0
      : Math.min(
          reservation.units,
          request.actualUnits === undefined
            ? reservation.units
            : Math.max(0, Math.floor(request.actualUnits))
        );
  const finalCents =
    request.outcome === "release"
      ? 0
      : finalUnits === reservation.units
        ? reservation.cents
        : estimateAgentUsageCents(reservation.kind, finalUnits, config.unitCosts);
  const refundUnits = reservation.units - finalUnits;
  const refundCents = reservation.cents - finalCents;
  const nextStatus = request.outcome === "release" ? "released" : "committed";

  if (refundUnits === 0 && refundCents === 0) {
    return {
      outcome: { status: nextStatus, changed: true },
      apply: () => {
        transaction.set(
          reservationRef,
          { status: nextStatus, updated_at: now, settled_at: now },
          { merge: true }
        );
      },
    };
  }

  const { user: userRef, platform: platformRef } = refs(
    db,
    request.userId,
    reservation.month,
    request.key
  );
  const [userSnapshot, platformSnapshot] = await Promise.all([
    transaction.get(userRef),
    transaction.get(platformRef),
  ]);
  const userData = userSnapshot.data();
  const used = counters(userData?.used);
  const platformData = platformSnapshot.data();

  return {
    outcome: { status: nextStatus, changed: true },
    apply: () => {
      transaction.set(
        reservationRef,
        {
          status: nextStatus,
          units: finalUnits,
          cents: finalCents,
          updated_at: now,
          settled_at: now,
        },
        { merge: true }
      );
      transaction.set(userRef, {
        user_id: request.userId,
        month: reservation.month,
        used: {
          ...used,
          [reservation.kind]: Math.max(0, used[reservation.kind] - refundUnits),
        },
        reserved_cents: Math.max(0, wholeNumber(userData?.reserved_cents) - refundCents),
        created_at:
          typeof userData?.created_at === "string" ? userData.created_at : now,
        updated_at: now,
      } satisfies AgentUsageDocument);
      transaction.set(platformRef, {
        month: reservation.month,
        reserved_cents: Math.max(
          0,
          wholeNumber(platformData?.reserved_cents) - refundCents
        ),
        reservation_count: wholeNumber(platformData?.reservation_count),
        updated_at: now,
      } satisfies AgentPlatformUsageDocument);
    },
  };
}

const TRANSACTION_OPTIONS = { maxAttempts: 10 } as const;

/** Reserves usage on its own transaction. Use the staged form to join one. */
export async function reserveAgentUsage(
  db: Firestore,
  request: ReserveAgentUsageRequest
): Promise<ReserveAgentUsageOutcome> {
  return db.runTransaction(async (transaction) => {
    const staged = await stageAgentUsageReservation(transaction, db, request);
    staged.apply();
    return staged.outcome;
  }, TRANSACTION_OPTIONS);
}

/** Commits or refunds a reservation. Safe to call more than once. */
export async function settleAgentUsage(
  db: Firestore,
  request: SettleAgentUsageRequest
): Promise<SettleAgentUsageOutcome> {
  return db.runTransaction(async (transaction) => {
    const staged = await stageAgentUsageSettlement(transaction, db, request);
    staged.apply();
    return staged.outcome;
  }, TRANSACTION_OPTIONS);
}

export type AgentUsageSummary = {
  month: string;
  resetsAt: string;
  allowance: AgentAllowance;
  used: UsageCounters;
  remaining: UsageCounters;
  /** True when the shared platform ceiling cannot fit another background run. */
  platformCeilingReached: boolean;
};

/** Read-only view for the owner. It never exposes platform-wide figures. */
export async function getAgentUsageSummary(
  db: Firestore,
  userId: string,
  allowance: AgentAllowance,
  options: { now?: string; config?: AgentPlatformConfig } = {}
): Promise<AgentUsageSummary> {
  const now = isoNow(options.now);
  const config = options.config ?? getAgentPlatformConfig();
  const month = utcMonthKey(now);
  const [userSnapshot, platformSnapshot] = await Promise.all([
    db.collection(COLLECTIONS.WORK_AGENT_USAGE).doc(agentUsageDocumentId(userId, month)).get(),
    db.collection(COLLECTIONS.WORK_PLATFORM_USAGE).doc(month).get(),
  ]);
  const used = counters(userSnapshot.data()?.used);
  const remaining = emptyCounters();
  for (const kind of AGENT_USAGE_KINDS) {
    remaining[kind] = Math.max(0, allowanceForKind(allowance, kind) - used[kind]);
  }
  const platformCents = wholeNumber(platformSnapshot.data()?.reserved_cents);
  return {
    month,
    resetsAt: nextUtcMonthStart(now),
    allowance,
    used,
    remaining,
    platformCeilingReached:
      platformCents + config.unitCosts.backgroundRunCents > config.ceilingCents,
  };
}

export type AgentPlatformUsageReport = {
  month: string;
  reservedCents: number;
  reservationCount: number;
  ceilingCents: number;
  remainingCents: number;
};

/** Operator view of the shared ceiling. */
export async function getAgentPlatformUsageReport(
  db: Firestore,
  options: { now?: string; config?: AgentPlatformConfig } = {}
): Promise<AgentPlatformUsageReport> {
  const now = isoNow(options.now);
  const config = options.config ?? getAgentPlatformConfig();
  const month = utcMonthKey(now);
  const snapshot = await db.collection(COLLECTIONS.WORK_PLATFORM_USAGE).doc(month).get();
  const reservedCents = wholeNumber(snapshot.data()?.reserved_cents);
  return {
    month,
    reservedCents,
    reservationCount: wholeNumber(snapshot.data()?.reservation_count),
    ceilingCents: config.ceilingCents,
    remainingCents: Math.max(0, config.ceilingCents - reservedCents),
  };
}

const STALE_RESERVATION_MS = 15 * 60 * 1000;

/**
 * Settles reservations a crashed worker left open.
 *
 * A run reservation whose cycle never started (missing, or ended without a
 * start time) is refunded. One whose cycle did start, or a plan or session
 * reservation older than the grace period, is committed, since the provider
 * may well have been called and over-counting is the safe direction.
 */
export async function sweepStaleAgentReservations(
  db: Firestore,
  options: { now?: string; limit?: number; graceMs?: number } = {}
) {
  const now = isoNow(options.now);
  const limit = Math.min(Math.max(Math.floor(options.limit ?? 50), 1), 200);
  const cutoff = new Date(
    new Date(now).getTime() - (options.graceMs ?? STALE_RESERVATION_MS)
  ).toISOString();

  const snapshot = await db
    .collection(COLLECTIONS.WORK_AGENT_USAGE_RESERVATIONS)
    .where("status", "==", "reserved")
    .limit(limit)
    .get();

  let committed = 0;
  let released = 0;
  let skipped = 0;
  for (const document of snapshot.docs) {
    const reservation = parseReservation(document.data());
    if (!reservation || reservation.created_at > cutoff) {
      skipped += 1;
      continue;
    }
    let outcome: "commit" | "release" = "commit";
    if (reservation.subject_kind === "cycle" && reservation.subject_id) {
      const cycle = await db
        .collection(COLLECTIONS.WORK_MISSION_CYCLES)
        .doc(reservation.subject_id)
        .get();
      const cycleData = cycle.data();
      const startedAt = cycleData?.started_at;
      const cycleStarted = typeof startedAt === "string" && startedAt.length > 0;
      const cycleStatus = cycleData?.status;
      const neverStarted =
        !cycle.exists ||
        (!cycleStarted &&
          (cycleStatus === "queued" ||
            cycleStatus === "skipped" ||
            cycleStatus === "failed"));
      if (neverStarted) outcome = "release";
    }
    const result = await settleAgentUsage(db, {
      userId: reservation.user_id,
      key: reservation.key,
      outcome,
      now,
    });
    if (result.status === "committed") committed += 1;
    else if (result.status === "released") released += 1;
    else skipped += 1;
  }
  return { scanned: snapshot.size, committed, released, skipped };
}
