import { createHash } from "crypto";
import { MemoryPublicApiRateLimiter } from "@/lib/developer/public-api-rate-limit";
import { createRateLimiter, isRedisConfigured, redisGet, redisSet } from "@/lib/redis";
import { createServerLogger } from "@/lib/server-logger";

/**
 * Limits Rearvy enforces before it calls a service, on top of the service's
 * own enforcement.
 *
 * Two budgets apply to every invoke. The service's dedicated Rearvy key is one
 * key shared by every Rearvy user, so its declared per-minute and per-day
 * limits are counted once across all callers and all server instances. Each
 * user's plan limits are counted per user. Both use Upstash Redis when it is
 * configured — the same backend as the public API limiter — and degrade to the
 * existing process-local limiter otherwise, so a Redis outage never removes
 * the bounds entirely.
 *
 * Cooldowns remember a service's own `Retry-After`, so Rearvy stops calling a
 * service that asked it to wait instead of discovering the limit again on every
 * request.
 */

const log = createServerLogger("ServiceLimits");

export interface ServiceRatePolicy {
  perMinute: number | null;
  perDay: number | null;
}

export type ServiceLimitScope = "service" | "user";

export type ServiceLimitVerdict =
  | { allowed: true }
  | { allowed: false; scope: ServiceLimitScope; retryAfterSeconds: number; resetAt: string };

const MAX_COOLDOWN_SECONDS = 86_400;
const memoryLimiter = new MemoryPublicApiRateLimiter();
const distributedLimiters = new Map<string, ReturnType<typeof createRateLimiter>>();
const memoryCooldowns = new Map<string, number>();

function hashIdentifier(value: string) {
  return createHash("sha256").update(value).digest("hex").slice(0, 32);
}

function hasLimits(policy: ServiceRatePolicy | null | undefined): policy is ServiceRatePolicy {
  return Boolean(policy && (policy.perMinute || policy.perDay));
}

function distributedLimiter(scope: ServiceLimitScope, window: "minute" | "day", tokens: number) {
  // The limit is part of the key, so a service that changes its declared limit
  // starts a fresh window instead of inheriting counts sized for the old one.
  const key = `${scope}/${window}/${tokens}`;
  const cached = distributedLimiters.get(key);
  if (cached) return cached;
  const limiter = createRateLimiter({
    tokens,
    window: window === "minute" ? "1 m" : "1 d",
    prefix: `@rearvy/service-limits/${key}`,
  });
  distributedLimiters.set(key, limiter);
  return limiter;
}

function blocked(scope: ServiceLimitScope, resetAtMs: number, now: number): ServiceLimitVerdict {
  const retryAfterSeconds = Math.max(1, Math.ceil((resetAtMs - now) / 1_000));
  return { allowed: false, scope, retryAfterSeconds, resetAt: new Date(now + retryAfterSeconds * 1_000).toISOString() };
}

function consumeInMemory(
  scope: ServiceLimitScope,
  identifier: string,
  policy: ServiceRatePolicy,
  now: number
): ServiceLimitVerdict {
  const result = memoryLimiter.consume(
    `service-limits:${scope}:${identifier}`,
    {
      minute: policy.perMinute ?? Number.POSITIVE_INFINITY,
      day: policy.perDay ?? Number.POSITIVE_INFINITY,
    },
    now
  );
  return result.success ? { allowed: true } : blocked(scope, result.resetAt, now);
}

async function consume(
  scope: ServiceLimitScope,
  identifier: string,
  policy: ServiceRatePolicy,
  now: number
): Promise<ServiceLimitVerdict> {
  if (!isRedisConfigured()) return consumeInMemory(scope, identifier, policy, now);

  try {
    const windows: Array<["minute" | "day", number]> = [];
    if (policy.perMinute) windows.push(["minute", policy.perMinute]);
    if (policy.perDay) windows.push(["day", policy.perDay]);

    for (const [window, tokens] of windows) {
      const result = await distributedLimiter(scope, window, tokens).limit(identifier);
      if (!result.success) return blocked(scope, Number(result.reset), now);
    }
    return { allowed: true };
  } catch (error) {
    log.warn("Distributed service limiter unavailable; using the local limiter.", {
      error: error instanceof Error ? error.message : String(error),
    });
    return consumeInMemory(scope, identifier, policy, now);
  }
}

/**
 * Spends one call from the user's budget and then one from the shared key's.
 * The user's budget is checked first because it is usually the tighter one,
 * and a user at their own limit must not use up capacity other users share.
 */
export async function consumeServiceCallLimits(input: {
  listingId: string;
  userId: string;
  shared: ServiceRatePolicy | null;
  user: ServiceRatePolicy | null;
  now?: number;
}): Promise<ServiceLimitVerdict> {
  const now = input.now ?? Date.now();

  if (hasLimits(input.user)) {
    const verdict = await consume(
      "user",
      `${input.listingId}:${hashIdentifier(input.userId)}`,
      input.user,
      now
    );
    if (!verdict.allowed) return verdict;
  }

  if (hasLimits(input.shared)) {
    const verdict = await consume("service", input.listingId, input.shared, now);
    if (!verdict.allowed) return verdict;
  }

  return { allowed: true };
}

function cooldownKey(listingId: string, scope: ServiceLimitScope, userId: string) {
  return scope === "service"
    ? `rearvy:service-cooldown:${listingId}`
    : `rearvy:service-cooldown:${listingId}:${hashIdentifier(userId)}`;
}

/** Remembers a service's request to wait, for everyone (service) or one user. */
export async function recordServiceCooldown(input: {
  listingId: string;
  userId: string;
  scope: ServiceLimitScope;
  retryAfterSeconds: number;
  now?: number;
}): Promise<number> {
  const now = input.now ?? Date.now();
  const seconds = Math.min(Math.max(1, Math.ceil(input.retryAfterSeconds)), MAX_COOLDOWN_SECONDS);
  const until = now + seconds * 1_000;
  const key = cooldownKey(input.listingId, input.scope, input.userId);

  const existing = memoryCooldowns.get(key) ?? 0;
  memoryCooldowns.set(key, Math.max(existing, until));
  if (isRedisConfigured()) {
    await redisSet(key, Math.max(existing, until), seconds);
  }
  return until;
}

/** Epoch ms until which the service is cooling down for this user, or null. */
export async function readServiceCooldown(input: {
  listingId: string;
  userId: string;
  now?: number;
}): Promise<number | null> {
  const now = input.now ?? Date.now();
  const keys = [
    cooldownKey(input.listingId, "service", input.userId),
    cooldownKey(input.listingId, "user", input.userId),
  ];

  let until = 0;
  for (const key of keys) {
    const local = memoryCooldowns.get(key);
    if (local !== undefined) {
      if (local <= now) memoryCooldowns.delete(key);
      else until = Math.max(until, local);
    }
  }

  if (isRedisConfigured()) {
    const shared = await Promise.all(keys.map((key) => redisGet<number>(key)));
    for (const value of shared) {
      const numeric = Number(value);
      if (Number.isFinite(numeric) && numeric > now) until = Math.max(until, numeric);
    }
  }

  return until > now ? until : null;
}
