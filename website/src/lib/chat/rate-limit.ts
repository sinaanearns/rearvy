import {
  createRateLimiter,
  getRedisClient,
  isRedisConfigured,
} from "@/lib/redis";

export const CHAT_RATE_LIMIT_WINDOW_MS = 60_000;
export const CHAT_RATE_LIMIT_MAX = 60;

const MAX_MEMORY_IDENTIFIERS = 10_000;

type MemoryCounter = {
  startedAt: number;
  count: number;
  lastSeenAt: number;
};

export type ChatRateLimitResult = {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
  retryAfterSeconds: number;
  backend: "redis" | "memory";
};

/**
 * Bounded local fallback for development and a Redis degradation path. The
 * distributed limiter is preferred whenever the deployment has Redis set up.
 */
export class MemoryChatRateLimiter {
  private readonly counters = new Map<string, MemoryCounter>();

  consume(userId: string, now = Date.now()): ChatRateLimitResult {
    this.prune(now);
    const existing = this.counters.get(userId);
    const counter: MemoryCounter = existing
      ? { ...existing, lastSeenAt: now }
      : { startedAt: now, count: 0, lastSeenAt: now };

    if (now - counter.startedAt >= CHAT_RATE_LIMIT_WINDOW_MS) {
      counter.startedAt = now;
      counter.count = 0;
    }

    const resetAt = counter.startedAt + CHAT_RATE_LIMIT_WINDOW_MS;
    if (counter.count >= CHAT_RATE_LIMIT_MAX) {
      this.counters.set(userId, counter);
      return {
        allowed: false,
        limit: CHAT_RATE_LIMIT_MAX,
        remaining: 0,
        resetAt,
        retryAfterSeconds: Math.max(1, Math.ceil((resetAt - now) / 1_000)),
        backend: "memory",
      };
    }

    counter.count += 1;
    this.counters.set(userId, counter);
    return {
      allowed: true,
      limit: CHAT_RATE_LIMIT_MAX,
      remaining: Math.max(0, CHAT_RATE_LIMIT_MAX - counter.count),
      resetAt,
      retryAfterSeconds: 0,
      backend: "memory",
    };
  }

  private prune(now: number) {
    if (this.counters.size < MAX_MEMORY_IDENTIFIERS) return;

    for (const [userId, counter] of this.counters) {
      if (now - counter.lastSeenAt >= CHAT_RATE_LIMIT_WINDOW_MS) {
        this.counters.delete(userId);
      }
    }

    while (this.counters.size >= MAX_MEMORY_IDENTIFIERS) {
      const oldest = this.counters.keys().next().value as string | undefined;
      if (!oldest) break;
      this.counters.delete(oldest);
    }
  }
}

const memoryLimiter = new MemoryChatRateLimiter();
let distributedLimiter: ReturnType<typeof createRateLimiter> | null = null;

function getDistributedLimiter() {
  if (!distributedLimiter) {
    distributedLimiter = createRateLimiter({
      tokens: CHAT_RATE_LIMIT_MAX,
      window: "1 m",
      prefix: "@rearvy/chat",
    });
  }
  return distributedLimiter;
}

export async function checkChatRateLimit(
  userId: string
): Promise<ChatRateLimitResult> {
  if (!isRedisConfigured() || !getRedisClient()) {
    return memoryLimiter.consume(userId);
  }

  try {
    const result = await getDistributedLimiter().limit(userId);
    const resetAt = Number(result.reset ?? Date.now() + CHAT_RATE_LIMIT_WINDOW_MS);
    return {
      allowed: Boolean(result.success),
      limit: Number(result.limit ?? CHAT_RATE_LIMIT_MAX),
      remaining: Math.max(0, Number(result.remaining ?? 0)),
      resetAt,
      retryAfterSeconds: result.success
        ? 0
        : Math.max(1, Math.ceil((resetAt - Date.now()) / 1_000)),
      backend: "redis",
    };
  } catch {
    // Redis outages must not turn chat into an unbounded public resource.
    return memoryLimiter.consume(userId);
  }
}

export function chatRateLimitHeaders(result: ChatRateLimitResult) {
  return {
    "X-RateLimit-Limit": String(result.limit),
    "X-RateLimit-Remaining": String(result.remaining),
    "X-RateLimit-Reset": String(Math.ceil(result.resetAt / 1_000)),
    ...(result.retryAfterSeconds > 0
      ? { "Retry-After": String(result.retryAfterSeconds) }
      : {}),
  };
}
