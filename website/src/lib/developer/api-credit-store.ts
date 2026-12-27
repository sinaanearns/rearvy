import { randomUUID } from "node:crypto";

import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { createServerLogger } from "@/lib/server-logger";
import { CONTACT_EMAIL } from "@/lib/utils/constants";

import {
  SERVICE_PAYMENT_HOLD_TTL_MS,
  canHoldServicePayment,
  earningPayableAt,
  purchasedBalanceOf,
  purchasedShareOfAiCharge,
  splitServicePayment,
} from "./service-payment-policy";
import {
  dailyRefillTopUpMicrousd,
  API_CREDIT_RESERVATION_TTL_MS,
  API_CREDIT_WELCOME_GRANT_MICRODOLLARS,
  createApiCreditBalance,
  type ApiCreditBalance,
} from "./api-credit-policy";

const log = createServerLogger("ApiCreditStore");
const LEDGER_SUBCOLLECTION = "ledger";
const RESERVATIONS_SUBCOLLECTION = "reservations";
/** Holds for paying another business's tool; kept apart from AI reservations. */
const SERVICE_HOLDS_SUBCOLLECTION = "service_holds";

type StoredApiCreditAccount = {
  user_id: string;
  currency: "USD";
  balance_microusd: number;
  reserved_microusd: number;
  total_granted_microusd: number;
  total_purchased_microusd: number;
  total_consumed_microusd: number;
  /**
   * The part of `balance_microusd` that was bought, not granted. Only this
   * part can pay another business's tool (see service-payment-policy.ts).
   */
  purchased_balance_microusd: number;
  /** Purchased credit held for tool payments; also counted in `reserved_microusd`. */
  reserved_purchased_microusd: number;
  welcome_grant_awarded_at: string;
  /** UTC day (YYYY-MM-DD) the daily floor was last applied. */
  last_daily_refill_date: string;
  created_at: string;
  updated_at: string;
};

type StoredApiCreditReservation = {
  id: string;
  user_id: string;
  api_key_id: string;
  endpoint: string;
  amount_microusd: number;
  request_id: string;
  created_at: string;
  expires_at: string;
};

export type ApiCreditReservation = {
  id: string;
  amountMicrousd: number;
  balance: ApiCreditBalance;
};

export type ApiCreditReservationResult =
  | { ok: true; reservation: ApiCreditReservation }
  | { ok: false; balance: ApiCreditBalance; requiredMicrousd: number };

function finiteMicrousd(value: unknown) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.floor(value))
    : 0;
}

function accountReference(userId: string) {
  return adminDb.collection(COLLECTIONS.API_CREDIT_ACCOUNTS).doc(userId);
}

function reservationReference(userId: string, reservationId: string) {
  return accountReference(userId)
    .collection(RESERVATIONS_SUBCOLLECTION)
    .doc(reservationId);
}

function ledgerReference(userId: string, entryId: string) {
  return accountReference(userId).collection(LEDGER_SUBCOLLECTION).doc(entryId);
}

function accountFromSnapshot(
  snapshot: FirebaseFirestore.DocumentSnapshot
): StoredApiCreditAccount | null {
  const data = snapshot.data();
  if (!data || typeof data.user_id !== "string" || !data.user_id) return null;

  const balance = finiteMicrousd(data.balance_microusd);
  const totalPurchased = finiteMicrousd(data.total_purchased_microusd);
  return {
    user_id: data.user_id,
    currency: "USD",
    balance_microusd: balance,
    reserved_microusd: finiteMicrousd(data.reserved_microusd),
    total_granted_microusd: finiteMicrousd(data.total_granted_microusd),
    total_purchased_microusd: totalPurchased,
    total_consumed_microusd: finiteMicrousd(data.total_consumed_microusd),
    purchased_balance_microusd: purchasedBalanceOf({
      storedPurchasedMicrousd:
        typeof data.purchased_balance_microusd === "number" ? data.purchased_balance_microusd : undefined,
      balanceMicrousd: balance,
      totalPurchasedMicrousd: totalPurchased,
    }),
    reserved_purchased_microusd: finiteMicrousd(data.reserved_purchased_microusd),
    welcome_grant_awarded_at:
      typeof data.welcome_grant_awarded_at === "string"
        ? data.welcome_grant_awarded_at
        : new Date(0).toISOString(),
    last_daily_refill_date:
      typeof data.last_daily_refill_date === "string" ? data.last_daily_refill_date : "",
    created_at:
      typeof data.created_at === "string" ? data.created_at : new Date(0).toISOString(),
    updated_at:
      typeof data.updated_at === "string" ? data.updated_at : new Date(0).toISOString(),
  };
}

function reservationFromSnapshot(
  snapshot: FirebaseFirestore.DocumentSnapshot
): StoredApiCreditReservation | null {
  const data = snapshot.data();
  if (!data || typeof data.user_id !== "string" || typeof data.api_key_id !== "string") {
    return null;
  }

  const amount = finiteMicrousd(data.amount_microusd);
  if (!amount) return null;

  return {
    id: snapshot.id,
    user_id: data.user_id,
    api_key_id: data.api_key_id,
    endpoint: typeof data.endpoint === "string" ? data.endpoint : "unknown",
    amount_microusd: amount,
    request_id: typeof data.request_id === "string" ? data.request_id : "",
    created_at:
      typeof data.created_at === "string" ? data.created_at : new Date(0).toISOString(),
    expires_at:
      typeof data.expires_at === "string" ? data.expires_at : new Date(0).toISOString(),
  };
}

function utcDay(iso: string) {
  return iso.slice(0, 10);
}

/**
 * Tops the spendable balance up to the daily floor the first time an account is
 * touched on a new UTC day. Held (reserved) credit is not spendable, so it does
 * not count toward the floor; balances above the floor receive nothing.
 */
function applyDailyRefill(
  transaction: FirebaseFirestore.Transaction,
  account: StoredApiCreditAccount,
  now: string
): StoredApiCreditAccount {
  const today = utcDay(now);
  if (account.last_daily_refill_date === today) return account;

  const topUp = dailyRefillTopUpMicrousd({
    balanceMicrousd: account.balance_microusd,
    lastRefillDay: account.last_daily_refill_date,
    today,
  });
  const updated: StoredApiCreditAccount = {
    ...account,
    balance_microusd: account.balance_microusd + topUp,
    total_granted_microusd: account.total_granted_microusd + topUp,
    last_daily_refill_date: today,
    updated_at: now,
  };
  transaction.set(accountReference(account.user_id), updated);
  if (topUp > 0) {
    transaction.set(ledgerReference(account.user_id, `daily-refill-${today}`), {
      type: "grant",
      source: "daily_refill",
      amount_microusd: topUp,
      balance_after_microusd: updated.balance_microusd,
      created_at: now,
    });
  }
  return updated;
}

function createInitialAccount(userId: string, now: string): StoredApiCreditAccount {
  return {
    user_id: userId,
    currency: "USD",
    balance_microusd: API_CREDIT_WELCOME_GRANT_MICRODOLLARS,
    reserved_microusd: 0,
    total_granted_microusd: API_CREDIT_WELCOME_GRANT_MICRODOLLARS,
    total_purchased_microusd: 0,
    total_consumed_microusd: 0,
    purchased_balance_microusd: 0,
    reserved_purchased_microusd: 0,
    welcome_grant_awarded_at: now,
    last_daily_refill_date: utcDay(now),
    created_at: now,
    updated_at: now,
  };
}

function createBalance(account: StoredApiCreditAccount) {
  return createApiCreditBalance({
    balanceMicrousd: account.balance_microusd,
    reservedMicrousd: account.reserved_microusd,
  });
}

function writeWelcomeGrant(
  transaction: FirebaseFirestore.Transaction,
  account: StoredApiCreditAccount
) {
  const accountRef = accountReference(account.user_id);
  transaction.set(accountRef, account);
  transaction.set(ledgerReference(account.user_id, "welcome-grant"), {
    type: "grant",
    source: "welcome",
    amount_microusd: API_CREDIT_WELCOME_GRANT_MICRODOLLARS,
    balance_after_microusd: account.balance_microusd,
    created_at: account.welcome_grant_awarded_at,
  });
}

function accountOrWelcomeGrant(
  transaction: FirebaseFirestore.Transaction,
  snapshot: FirebaseFirestore.DocumentSnapshot,
  userId: string,
  now: string
) {
  const account = accountFromSnapshot(snapshot);
  if (account) return applyDailyRefill(transaction, account, now);

  const initial = createInitialAccount(userId, now);
  writeWelcomeGrant(transaction, initial);
  return initial;
}

/**
 * Ensures a business receives its one-time welcome grant and today's daily refill. The account document
 * is the balance authority shared by every API key owned by that user.
 */
export async function ensureApiCreditAccount(userId: string) {
  const accountRef = accountReference(userId);
  const now = new Date().toISOString();

  const account = await adminDb.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(accountRef);
    return accountOrWelcomeGrant(transaction, snapshot, userId, now);
  });

  return createBalance(account);
}

async function releaseCreditReservation(input: {
  userId: string;
  reservationId: string;
  reason: "provider_error" | "expired" | "cancelled";
}) {
  const accountRef = accountReference(input.userId);
  const reservationRef = reservationReference(input.userId, input.reservationId);

  return adminDb.runTransaction(async (transaction) => {
    const [accountSnapshot, reservationSnapshot] = await Promise.all([
      transaction.get(accountRef),
      transaction.get(reservationRef),
    ]);
    const now = new Date().toISOString();
    const reservation = reservationFromSnapshot(reservationSnapshot);
    const account = accountOrWelcomeGrant(
      transaction,
      accountSnapshot,
      input.userId,
      now
    );
    if (!reservation) return createBalance(account);
    const released = Math.min(account.reserved_microusd, reservation.amount_microusd);
    const updated: StoredApiCreditAccount = {
      ...account,
      reserved_microusd: Math.max(0, account.reserved_microusd - released),
      updated_at: now,
    };
    transaction.set(accountRef, updated);
    transaction.delete(reservationRef);
    transaction.set(ledgerReference(input.userId, `release-${reservation.id}`), {
      type: "release",
      reason: input.reason,
      reservation_id: reservation.id,
      amount_microusd: released,
      balance_after_microusd: updated.balance_microusd,
      created_at: now,
    });

    return createBalance(updated);
  });
}

async function releaseExpiredApiCreditReservations(userId: string) {
  const now = new Date().toISOString();
  const expired = await accountReference(userId)
    .collection(RESERVATIONS_SUBCOLLECTION)
    .where("expires_at", "<=", now)
    .limit(100)
    .get();

  await Promise.all(
    expired.docs.map(async (reservation) => {
      try {
        await releaseCreditReservation({
          userId,
          reservationId: reservation.id,
          reason: "expired",
        });
      } catch (error) {
        log.warn("Failed to release expired API credit reservation", {
          userId,
          reservationId: reservation.id,
          errorName: error instanceof Error ? error.name : "unknown",
        });
      }
    })
  );
}

/** Read a current, spendable balance and recover any abandoned in-flight holds. */
export async function getApiCreditBalance(userId: string) {
  await releaseExpiredApiCreditReservations(userId);
  return ensureApiCreditAccount(userId);
}

/**
 * Atomically holds the maximum cost of an accepted request before contacting a
 * provider. This is the enforcement point that prevents concurrent keys from
 * overspending a shared business balance.
 */
export async function reserveApiCredits(input: {
  userId: string;
  apiKeyId: string;
  endpoint: string;
  requestId: string;
  amountMicrousd: number;
}): Promise<ApiCreditReservationResult> {
  const amount = finiteMicrousd(input.amountMicrousd);
  if (!amount) {
    throw new Error("API credit reservation must be greater than zero.");
  }

  await releaseExpiredApiCreditReservations(input.userId);

  const accountRef = accountReference(input.userId);
  const reservationId = randomUUID();
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + API_CREDIT_RESERVATION_TTL_MS).toISOString();

  return adminDb.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(accountRef);
    const account = accountOrWelcomeGrant(transaction, snapshot, input.userId, now);
    const balance = createBalance(account);
    if (balance.available_microusd < amount) {
      return { ok: false, balance, requiredMicrousd: amount };
    }

    const updated: StoredApiCreditAccount = {
      ...account,
      reserved_microusd: account.reserved_microusd + amount,
      updated_at: now,
    };
    const reservation: StoredApiCreditReservation = {
      id: reservationId,
      user_id: input.userId,
      api_key_id: input.apiKeyId,
      endpoint: input.endpoint,
      amount_microusd: amount,
      request_id: input.requestId,
      created_at: now,
      expires_at: expiresAt,
    };

    transaction.set(accountRef, updated);
    transaction.set(reservationReference(input.userId, reservationId), reservation);
    transaction.set(ledgerReference(input.userId, `reserve-${reservationId}`), {
      type: "reserve",
      reservation_id: reservationId,
      api_key_id: input.apiKeyId,
      endpoint: input.endpoint,
      request_id: input.requestId,
      amount_microusd: amount,
      balance_after_microusd: updated.balance_microusd,
      created_at: now,
      expires_at: expiresAt,
    });

    return {
      ok: true,
      reservation: {
        id: reservationId,
        amountMicrousd: amount,
        balance: createBalance(updated),
      },
    };
  });
}

/**
 * Settles a reservation after provider usage is known. Costs are capped by the
 * already-held maximum, so a malformed provider usage payload cannot overdraw
 * the customer account.
 */
export async function settleApiCreditReservation(input: {
  userId: string;
  reservationId: string;
  chargedMicrousd: number;
  usage?: Record<string, unknown> | null;
}) {
  const accountRef = accountReference(input.userId);
  const reservationRef = reservationReference(input.userId, input.reservationId);

  return adminDb.runTransaction(async (transaction) => {
    const [accountSnapshot, reservationSnapshot] = await Promise.all([
      transaction.get(accountRef),
      transaction.get(reservationRef),
    ]);
    const now = new Date().toISOString();
    const reservation = reservationFromSnapshot(reservationSnapshot);
    const account = accountOrWelcomeGrant(
      transaction,
      accountSnapshot,
      input.userId,
      now
    );
    if (!reservation) return createBalance(account);
    const charged = Math.min(
      reservation.amount_microusd,
      finiteMicrousd(input.chargedMicrousd)
    );
    const released = reservation.amount_microusd - charged;
    // AI use spends free credit first, keeping purchased credit for tools.
    const fromPurchased = purchasedShareOfAiCharge({
      chargedMicrousd: charged,
      balanceMicrousd: account.balance_microusd,
      purchasedMicrousd: account.purchased_balance_microusd,
    });
    const updated: StoredApiCreditAccount = {
      ...account,
      purchased_balance_microusd: account.purchased_balance_microusd - fromPurchased,
      balance_microusd: Math.max(0, account.balance_microusd - charged),
      reserved_microusd: Math.max(
        0,
        account.reserved_microusd - reservation.amount_microusd
      ),
      total_consumed_microusd: account.total_consumed_microusd + charged,
      updated_at: now,
    };

    transaction.set(accountRef, updated);
    transaction.delete(reservationRef);
    transaction.set(ledgerReference(input.userId, `settle-${reservation.id}`), {
      type: "settle",
      reservation_id: reservation.id,
      api_key_id: reservation.api_key_id,
      endpoint: reservation.endpoint,
      request_id: reservation.request_id,
      reserved_microusd: reservation.amount_microusd,
      charged_microusd: charged,
      released_microusd: released,
      usage: input.usage ?? null,
      balance_after_microusd: updated.balance_microusd,
      created_at: now,
    });

    return createBalance(updated);
  });
}

export async function releaseApiCreditReservation(input: {
  userId: string;
  reservationId: string;
  reason?: "provider_error" | "cancelled";
}) {
  return releaseCreditReservation({
    ...input,
    reason: input.reason ?? "provider_error",
  });
}

/* ---------------------------------------------------------------------- */
/* Paying another business's tool with purchased credit                   */
/* ---------------------------------------------------------------------- */

const EARNINGS_LEDGER_SUBCOLLECTION = "ledger";

function serviceHoldReference(userId: string, invocationId: string) {
  return accountReference(userId).collection(SERVICE_HOLDS_SUBCOLLECTION).doc(invocationId);
}

function earningsReference(ownerUserId: string) {
  return adminDb.collection(COLLECTIONS.SERVICE_EARNINGS).doc(ownerUserId);
}

type StoredServiceHold = {
  invocation_id: string;
  listing_id: string;
  owner_user_id: string;
  amount_microusd: number;
  created_at: string;
  expires_at: string;
};

function holdFromSnapshot(snapshot: FirebaseFirestore.DocumentSnapshot): StoredServiceHold | null {
  const data = snapshot.data();
  if (!data || typeof data.listing_id !== "string" || typeof data.owner_user_id !== "string") return null;
  const amount = finiteMicrousd(data.amount_microusd);
  if (!amount) return null;
  return {
    invocation_id: snapshot.id,
    listing_id: data.listing_id,
    owner_user_id: data.owner_user_id,
    amount_microusd: amount,
    created_at: typeof data.created_at === "string" ? data.created_at : new Date(0).toISOString(),
    expires_at: typeof data.expires_at === "string" ? data.expires_at : new Date(0).toISOString(),
  };
}

function purchasedAvailable(account: StoredApiCreditAccount) {
  return Math.max(
    0,
    Math.min(
      account.purchased_balance_microusd - account.reserved_purchased_microusd,
      account.balance_microusd - account.reserved_microusd
    )
  );
}

/** Purchased credit this person could pay a tool with right now. */
export async function getPurchasedCreditAvailable(userId: string) {
  await releaseExpiredServiceHolds(userId);
  const account = accountFromSnapshot(await accountReference(userId).get());
  return account ? purchasedAvailable(account) : 0;
}

/**
 * Holds the approved maximum of a tool payment from purchased credit, once
 * per invocation. Answers ok:false when purchased credit cannot cover it, and
 * the tool then does not run.
 */
export async function holdServicePayment(input: {
  userId: string;
  invocationId: string;
  listingId: string;
  ownerUserId: string;
  amountMicrousd: number;
}): Promise<{ ok: true } | { ok: false; availableMicrousd: number }> {
  const amount = finiteMicrousd(input.amountMicrousd);
  await releaseExpiredServiceHolds(input.userId);
  const accountRef = accountReference(input.userId);
  const holdRef = serviceHoldReference(input.userId, input.invocationId);

  return adminDb.runTransaction(async (transaction) => {
    const [accountSnapshot, holdSnapshot] = await Promise.all([transaction.get(accountRef), transaction.get(holdRef)]);
    const now = new Date().toISOString();
    const account = accountOrWelcomeGrant(transaction, accountSnapshot, input.userId, now);
    if (holdSnapshot.exists) return { ok: true as const };

    const allowed = canHoldServicePayment({
      amountMicrousd: amount,
      balanceMicrousd: account.balance_microusd,
      reservedMicrousd: account.reserved_microusd,
      purchasedMicrousd: account.purchased_balance_microusd,
      reservedPurchasedMicrousd: account.reserved_purchased_microusd,
    });
    if (!allowed) return { ok: false as const, availableMicrousd: purchasedAvailable(account) };

    const hold: StoredServiceHold = {
      invocation_id: input.invocationId,
      listing_id: input.listingId,
      owner_user_id: input.ownerUserId,
      amount_microusd: amount,
      created_at: now,
      expires_at: new Date(Date.parse(now) + SERVICE_PAYMENT_HOLD_TTL_MS).toISOString(),
    };
    const updated: StoredApiCreditAccount = {
      ...account,
      reserved_microusd: account.reserved_microusd + amount,
      reserved_purchased_microusd: account.reserved_purchased_microusd + amount,
      updated_at: now,
    };
    transaction.set(accountRef, updated);
    transaction.set(holdRef, hold);
    transaction.set(ledgerReference(input.userId, `service-hold-${input.invocationId}`), {
      type: "service_hold",
      invocation_id: input.invocationId,
      listing_id: input.listingId,
      amount_microusd: amount,
      balance_after_microusd: updated.balance_microusd,
      created_at: now,
    });
    return { ok: true as const };
  });
}

/**
 * Pays a tool from its hold after Rearvy verified the service's receipt.
 * Charges at most the hold, returns the rest, and records the business's
 * earning (less Rearvy's fee) in the same transaction. Settling twice, or
 * after a release, does nothing.
 */
export async function settleServicePayment(input: {
  userId: string;
  invocationId: string;
  chargedMicrousd: number;
}): Promise<{ chargedMicrousd: number } | null> {
  const accountRef = accountReference(input.userId);
  const holdRef = serviceHoldReference(input.userId, input.invocationId);

  return adminDb.runTransaction(async (transaction) => {
    const [accountSnapshot, holdSnapshot] = await Promise.all([transaction.get(accountRef), transaction.get(holdRef)]);
    const hold = holdFromSnapshot(holdSnapshot);
    if (!hold) return null;
    const earningsRef = earningsReference(hold.owner_user_id);
    const earningsSnapshot = await transaction.get(earningsRef);
    const now = new Date().toISOString();
    const account = accountOrWelcomeGrant(transaction, accountSnapshot, input.userId, now);

    const charged = Math.min(hold.amount_microusd, finiteMicrousd(input.chargedMicrousd));
    const updated: StoredApiCreditAccount = {
      ...account,
      balance_microusd: Math.max(0, account.balance_microusd - charged),
      purchased_balance_microusd: Math.max(0, account.purchased_balance_microusd - charged),
      reserved_microusd: Math.max(0, account.reserved_microusd - hold.amount_microusd),
      reserved_purchased_microusd: Math.max(0, account.reserved_purchased_microusd - hold.amount_microusd),
      total_consumed_microusd: account.total_consumed_microusd + charged,
      updated_at: now,
    };
    transaction.set(accountRef, updated);
    transaction.delete(holdRef);
    transaction.set(ledgerReference(input.userId, `service-pay-${input.invocationId}`), {
      type: "service_payment",
      invocation_id: input.invocationId,
      listing_id: hold.listing_id,
      held_microusd: hold.amount_microusd,
      charged_microusd: charged,
      released_microusd: hold.amount_microusd - charged,
      balance_after_microusd: updated.balance_microusd,
      created_at: now,
    });

    if (charged > 0) {
      const selfPayment = hold.owner_user_id === input.userId;
      const split = splitServicePayment(charged, selfPayment);
      const earnings = earningsSnapshot.data() ?? {};
      transaction.set(earningsRef, {
        owner_user_id: hold.owner_user_id,
        gross_microusd: finiteMicrousd(earnings.gross_microusd) + charged,
        fee_microusd: finiteMicrousd(earnings.fee_microusd) + split.feeMicrousd,
        net_microusd: finiteMicrousd(earnings.net_microusd) + split.netMicrousd,
        paid_out_microusd: finiteMicrousd(earnings.paid_out_microusd),
        updated_at: now,
      });
      transaction.set(earningsRef.collection(EARNINGS_LEDGER_SUBCOLLECTION).doc(`earning-${input.invocationId}`), {
        type: "earning",
        invocation_id: input.invocationId,
        listing_id: hold.listing_id,
        gross_microusd: charged,
        fee_microusd: split.feeMicrousd,
        net_microusd: split.netMicrousd,
        self_payment: selfPayment,
        payable_at: new Date(earningPayableAt(Date.parse(now))).toISOString(),
        created_at: now,
      });
    }
    return { chargedMicrousd: charged };
  });
}

/** Returns a whole tool hold: the tool did not run, broke its contract, or was never confirmed. */
export async function releaseServicePayment(input: {
  userId: string;
  invocationId: string;
  reason: "not_run" | "violation" | "expired";
}) {
  const accountRef = accountReference(input.userId);
  const holdRef = serviceHoldReference(input.userId, input.invocationId);
  return adminDb.runTransaction(async (transaction) => {
    const [accountSnapshot, holdSnapshot] = await Promise.all([transaction.get(accountRef), transaction.get(holdRef)]);
    const hold = holdFromSnapshot(holdSnapshot);
    if (!hold) return false;
    const now = new Date().toISOString();
    const account = accountOrWelcomeGrant(transaction, accountSnapshot, input.userId, now);
    transaction.set(accountRef, {
      ...account,
      reserved_microusd: Math.max(0, account.reserved_microusd - hold.amount_microusd),
      reserved_purchased_microusd: Math.max(0, account.reserved_purchased_microusd - hold.amount_microusd),
      updated_at: now,
    });
    transaction.delete(holdRef);
    transaction.set(ledgerReference(input.userId, `service-release-${input.invocationId}`), {
      type: "service_release",
      invocation_id: input.invocationId,
      listing_id: hold.listing_id,
      amount_microusd: hold.amount_microusd,
      reason: input.reason,
      created_at: now,
    });
    return true;
  });
}

/** Unconfirmed runs are never billed: an expired tool hold is returned in full. */
async function releaseExpiredServiceHolds(userId: string) {
  const expired = await accountReference(userId)
    .collection(SERVICE_HOLDS_SUBCOLLECTION)
    .where("expires_at", "<=", new Date().toISOString())
    .limit(50)
    .get();
  await Promise.all(
    expired.docs.map((doc) =>
      releaseServicePayment({ userId, invocationId: doc.id, reason: "expired" }).catch((error) => {
        log.warn("Failed to release an expired tool payment hold", {
          userId,
          invocationId: doc.id,
          errorName: error instanceof Error ? error.name : "unknown",
        });
      })
    )
  );
}

export function apiCreditBalanceHeaders(balance: ApiCreditBalance) {
  return {
    "X-Rearvy-Credits-Currency": balance.currency,
    "X-Rearvy-Credits-Remaining": balance.available_usd.toFixed(6),
    "X-Rearvy-Credit-Status": balance.status,
  };
}

export function apiCreditInsufficientPayload(input: {
  balance: ApiCreditBalance;
  requiredMicrousd: number;
}) {
  const empty = input.balance.available_microusd === 0;
  return {
    error: {
      type: empty ? "credit_balance_exhausted" : "insufficient_credits",
      message: empty
        ? `Your API credits are empty. Contact ${CONTACT_EMAIL} to add credits.`
        : `This request needs more API credit than is currently available. Contact ${CONTACT_EMAIL} to add credits, or reduce the requested output.`,
    },
    credit_balance: input.balance,
    required_microusd: finiteMicrousd(input.requiredMicrousd),
    top_up_contact: CONTACT_EMAIL,
  };
}
