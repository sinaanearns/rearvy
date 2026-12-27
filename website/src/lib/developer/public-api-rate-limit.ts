import { createRateLimiter, isRedisConfigured } from "@/lib/redis";

export type PublicApiRateLimitBucket =
  | "read"
  | "inference"
  | "write"
  /**
   * Keyed by client address rather than by key, and deliberately much tighter:
   * an anonymous caller is unidentified, so this bucket is the only thing
   * standing between free inference and an open proxy.
   */
  | "anonymous_inference";

export type PublicApiRateLimitPolicy = {
  minute: number;
  day: number;
};

export const PUBLIC_API_RATE_LIMITS: Record<
  PublicApiRateLimitBucket,
  PublicApiRateLimitPolicy
> = {
  read: { minute: 120, day: 10_000 },
  inference: { minute: 30, day: 1_000 },
  write: { minute: 10, day: 200 },
  // Enough for a person working in an editor; far too little to be worth
  // farming. Signing in lifts a caller into the `inference` bucket.
  anonymous_inference: { minute: 10, day: 200 },
};

export type PublicApiRateLimitResult = {
  success: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
  retryAfterSeconds: number;
  backend: "redis" | "memory";
};

type WindowCounter = {
  minuteStartedAt: number;
  minuteCount: number;
  dayStartedAt: number;
  dayCount: number;
  lastSeenAt: number;
};

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const MAX_MEMORY_IDENTIFIERS = 10_000;

/**
 * Process-local fallback used for local development and as a degradation path
 * if the distributed Redis limiter is unavailable. Production should configure
 * Upstash so limits are shared across serverless instances.
 */
export class MemoryPublicApiRateLimiter {
  private readonly counters = new Map<string, WindowCounter>();

  consume(
    identifier: string,
    policy: PublicApiRateLimitPolicy,
    now = Date.now()
  ): PublicApiRateLimitResult {
    this.prune(now);
    const existing = this.counters.get(identifier);
    const counter: WindowCounter = existing
      ? { ...existing, lastSeenAt: now }
      : {
          minuteStartedAt: now,
          minuteCount: 0,
          dayStartedAt: now,
          dayCount: 0,
          lastSeenAt: now,
        };

    if (now - counter.minuteStartedAt >= MINUTE_MS) {
      counter.minuteStartedAt = now;
      counter.minuteCount = 0;
    }
    if (now - counter.dayStartedAt >= DAY_MS) {
      counter.dayStartedAt = now;
      counter.dayCount = 0;
    }

    const minuteReset = counter.minuteStartedAt + MINUTE_MS;
    const dayReset = counter.dayStartedAt + DAY_MS;
    const minuteBlocked = counter.minuteCount >= policy.minute;
    const dayBlocked = counter.dayCount >= policy.day;

    if (minuteBlocked || dayBlocked) {
      const resetAt = minuteBlocked ? minuteReset : dayReset;
      this.counters.set(identifier, counter);
      return {
        success: false,
        limit: minuteBlocked ? policy.minute : policy.day,
        remaining: 0,
        resetAt,
        retryAfterSeconds: Math.max(1, Math.ceil((resetAt - now) / 1_000)),
        backend: "memory",
      };
    }

    counter.minuteCount += 1;
    counter.dayCount += 1;
    this.counters.set(identifier, counter);

    return {
      success: true,
      limit: policy.minute,
      remaining: Math.max(
        0,
        Math.min(policy.minute - counter.minuteCount, policy.day - counter.dayCount)
      ),
      resetAt: minuteReset,
      retryAfterSeconds: 0,
      backend: "memory",
    };
  }

  private prune(now: number) {
    if (this.counters.size < MAX_MEMORY_IDENTIFIERS) return;

    for (const [identifier, counter] of this.counters) {
      if (now - counter.lastSeenAt >= DAY_MS) {
        this.counters.delete(identifier);
      }
    }

    while (this.counters.size >= MAX_MEMORY_IDENTIFIERS) {
      const oldest = this.counters.keys().next().value as string | undefined;
      if (!oldest) break;
      this.counters.delete(oldest);
    }
  }
}

const memoryLimiter = new MemoryPublicApiRateLimiter();
const distributedLimiters = new Map<
  PublicApiRateLimitBucket,
  {
    minute: ReturnType<typeof createRateLimiter>;
    day: ReturnType<typeof createRateLimiter>;
  }
>();

function getDistributedLimiters(bucket: PublicApiRateLimitBucket) {
  const cached = distributedLimiters.get(bucket);
  if (cached) return cached;

  const policy = PUBLIC_API_RATE_LIMITS[bucket];
  const created = {
    minute: createRateLimiter({
      tokens: policy.minute,
      window: "1 m",
      prefix: `@rearvy/public-api/${bucket}/minute`,
    }),
    day: createRateLimiter({
      tokens: policy.day,
      window: "1 d",
      prefix: `@rearvy/public-api/${bucket}/day`,
    }),
  };
  distributedLimiters.set(bucket, created);
  return created;
}

export async function checkPublicApiRateLimit(
  apiKeyId: string,
  bucket: PublicApiRateLimitBucket
): Promise<PublicApiRateLimitResult> {
  const policy = PUBLIC_API_RATE_LIMITS[bucket];
  const identifier = `${bucket}:${apiKeyId}`;

  if (!isRedisConfigured()) {
    return memoryLimiter.consume(identifier, policy);
  }

  try {
    const limiters = getDistributedLimiters(bucket);
    const [minute, day] = await Promise.all([
      limiters.minute.limit(apiKeyId),
      limiters.day.limit(apiKeyId),
    ]);
    const blocked = !minute.success ? minute : !day.success ? day : null;
    const resetAt = Number(blocked?.reset ?? minute.reset ?? Date.now() + MINUTE_MS);

    return {
      success: !blocked,
      limit: Number(blocked?.limit ?? minute.limit ?? policy.minute),
      remaining: blocked
        ? 0
        : Math.max(0, Math.min(Number(minute.remaining), Number(day.remaining))),
      resetAt,
      retryAfterSeconds: blocked
        ? Math.max(1, Math.ceil((resetAt - Date.now()) / 1_000))
        : 0,
      backend: "redis",
    };
  } catch {
    // A provider outage must not remove consumption bounds entirely.
    return memoryLimiter.consume(identifier, policy);
  }
}

export function publicApiRateLimitHeaders(result: PublicApiRateLimitResult) {
  return {
    "X-RateLimit-Limit": String(result.limit),
    "X-RateLimit-Remaining": String(result.remaining),
    "X-RateLimit-Reset": String(Math.ceil(result.resetAt / 1_000)),
    ...(result.retryAfterSeconds > 0
      ? { "Retry-After": String(result.retryAfterSeconds) }
      : {}),
  };
}
