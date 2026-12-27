import "server-only";
import { createHash } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";
import { isFreeCloudAIEnabled } from "@/lib/ai/free-cloud";
import { COLLECTIONS } from "@/lib/firebase/schema";
import type { DailyAiUsage } from "./daily-ai-usage";

const COLLECTION = COLLECTIONS.FREE_CLOUD_CHAT_ALLOWANCES;
const DAY_MS = 86_400_000;

function positiveLimit(name: string, fallback: number) {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1 || value > 1_000_000_000) {
    throw new Error(`Invalid ${name}`);
  }
  return value;
}

/**
 * The free allowance is a daily TOKEN budget: one per user and one shared by
 * everyone, both resetting at midnight UTC. The defaults fit about 10 users.
 */
export const DEFAULT_USER_DAILY_TOKENS = 50_000;
export const DEFAULT_SHARED_DAILY_TOKENS = 500_000;

export function freeCloudAllowancePolicy(now = Date.now()) {
  const resetAt = (Math.floor(now / DAY_MS) + 1) * DAY_MS;
  return {
    day: new Date(now).toISOString().slice(0, 10),
    resetAt,
    userLimit: positiveLimit("FREE_CLOUD_AI_USER_DAILY_TOKENS", DEFAULT_USER_DAILY_TOKENS),
    sharedLimit: positiveLimit("FREE_CLOUD_AI_SHARED_DAILY_TOKENS", DEFAULT_SHARED_DAILY_TOKENS),
  };
}

function readTokens(data: Record<string, unknown> | undefined) {
  // Only a missing document means zero. A present but broken counter is unknown,
  // not a new allowance, for both enforcement and the displayed balance.
  if (data === undefined) return 0;
  // Counters written before the token budget only had a request `count`. They
  // are valid but measured something else, so they start the token total at 0.
  if (!("tokens" in data) && typeof data.count === "number") return 0;
  const tokens = data.tokens;
  if (typeof tokens !== "number" || !Number.isSafeInteger(tokens) || tokens < 0) {
    throw new Error("Invalid cloud allowance counter");
  }
  return tokens;
}

function allowanceRefs(userId: string, db: Pick<Firestore, "collection">, day: string) {
  const userKey = createHash("sha256").update(userId).digest("hex");
  return {
    sharedRef: db.collection(COLLECTION).doc(`${day}_shared`),
    userRef: db.collection(COLLECTION).doc(`${day}_${userKey}`),
  };
}

function allowanceSnapshot(policy: ReturnType<typeof freeCloudAllowancePolicy>, userTokens: number, sharedTokens: number, now: number): DailyAiUsage {
  const userRemaining = Math.max(0, policy.userLimit - userTokens);
  const sharedRemaining = Math.max(0, policy.sharedLimit - sharedTokens);
  return {
    status: "limited", unit: "tokens", limit: policy.userLimit, used: userTokens,
    remaining: Math.min(userRemaining, sharedRemaining), resetAt: policy.resetAt, measuredAt: now,
    exhaustedBy: userRemaining === 0 ? "user" : sharedRemaining === 0 ? "shared" : null,
    sharedLimited: sharedRemaining < userRemaining, remainingTokens: null,
  };
}

/** A consistent read of the same counters, with no writes and no other users' counters disclosed. */
export async function readDailyAiUsage(userId: string, db: Pick<Firestore, "collection" | "runTransaction">, now = Date.now()): Promise<DailyAiUsage> {
  if (!userId) throw new Error("Cloud allowance requires an authenticated user");
  if (!isFreeCloudAIEnabled()) return { status: "unmetered", unit: "requests", measuredAt: now, resetAt: null, remainingTokens: null };
  const policy = freeCloudAllowancePolicy(now);
  const { sharedRef, userRef } = allowanceRefs(userId, db, policy.day);
  return db.runTransaction(async transaction => {
    const [shared, user] = await transaction.getAll(sharedRef, userRef);
    return allowanceSnapshot(policy, readTokens(user.data()), readTokens(shared.data()), now);
  });
}

/**
 * Gate before a turn starts. It writes nothing: tokens are spent afterwards by
 * recordFreeCloudTokens, once the provider reports what the turn really used.
 * A turn that starts under the limit may finish a little over it.
 */
export async function checkFreeCloudAllowance(
  userId: string,
  db: Pick<Firestore, "collection" | "runTransaction">,
  now = Date.now(),
) {
  if (!isFreeCloudAIEnabled()) return null;
  if (!userId) throw new Error("Cloud allowance requires an authenticated user");
  const policy = freeCloudAllowancePolicy(now);
  const { sharedRef, userRef } = allowanceRefs(userId, db, policy.day);
  return db.runTransaction(async transaction => {
    const [shared, user] = await transaction.getAll(sharedRef, userRef);
    const sharedTokens = readTokens(shared.data());
    const userTokens = readTokens(user.data());
    const scope = userTokens >= policy.userLimit ? "user" :
      sharedTokens >= policy.sharedLimit ? "shared" : null;
    const usage = allowanceSnapshot(policy, userTokens, sharedTokens, now);
    return {
      allowed: scope === null,
      scope,
      resetAt: policy.resetAt,
      userLimit: policy.userLimit,
      remaining: usage.status === "limited" ? usage.remaining : 0,
      usage,
    };
  });
}

/** Adds the tokens a finished turn really used to the user's and the shared daily totals. */
export async function recordFreeCloudTokens(
  userId: string,
  db: Pick<Firestore, "collection" | "runTransaction">,
  tokens: number,
  now = Date.now(),
) {
  if (!isFreeCloudAIEnabled() || !userId) return null;
  const used = Number.isFinite(tokens) ? Math.max(0, Math.floor(tokens)) : 0;
  if (used === 0) return null;
  const policy = freeCloudAllowancePolicy(now);
  const { sharedRef, userRef } = allowanceRefs(userId, db, policy.day);
  return db.runTransaction(async transaction => {
    const [shared, user] = await transaction.getAll(sharedRef, userRef);
    const sharedTokens = readTokens(shared.data()) + used;
    const userTokens = readTokens(user.data()) + used;
    // Cleanup can use a Firestore TTL policy on expires_at; no prompt or UID is stored.
    const metadata = { day: policy.day, expires_at: new Date(policy.resetAt + 7 * DAY_MS) };
    transaction.set(sharedRef, { ...metadata, tokens: sharedTokens });
    transaction.set(userRef, { ...metadata, tokens: userTokens });
    return allowanceSnapshot(policy, userTokens, sharedTokens, now);
  });
}
