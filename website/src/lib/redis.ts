import { Redis } from '@upstash/redis';
import { Ratelimit } from '@upstash/ratelimit';

/**
 * Global singleton reference to prevent multiple clients in development
 */
let cachedRedis: Redis | null = null;

/**
 * Checks if the required Upstash environment variables are present.
 */
export function isRedisConfigured(): boolean {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  return Boolean(url && token && url.startsWith('http'));
}

/**
 * Retrieves or initializes the Upstash Redis client.
 * Returns null gracefully if environment variables are not configured.
 */
export function getRedisClient(): Redis | null {
  if (!isRedisConfigured()) {
    return null;
  }

  if (cachedRedis) {
    return cachedRedis;
  }

  try {
    cachedRedis = new Redis({
      url: process.env.UPSTASH_REDIS_REST_URL!,
      token: process.env.UPSTASH_REDIS_REST_TOKEN!,
    });
    return cachedRedis;
  } catch (error) {
    console.warn('[Redis] Failed to initialize Upstash Redis client:', error);
    return null;
  }
}

/**
 * Direct Redis export (null-safe wrapper).
 */
export const redis = getRedisClient();

/**
 * Safe GET helper with JSON parsing.
 */
export async function redisGet<T>(key: string): Promise<T | null> {
  const client = getRedisClient();
  if (!client) return null;

  try {
    const data = await client.get<T>(key);
    return data ?? null;
  } catch (error) {
    console.warn(`[Redis] Error getting key "${key}":`, error);
    return null;
  }
}

/**
 * Safe SET helper with optional TTL in seconds.
 */
export async function redisSet(
  key: string,
  value: unknown,
  ttlSeconds?: number
): Promise<boolean> {
  const client = getRedisClient();
  if (!client) return false;

  try {
    if (typeof ttlSeconds === 'number' && ttlSeconds > 0) {
      await client.set(key, value, { ex: ttlSeconds });
    } else {
      await client.set(key, value);
    }
    return true;
  } catch (error) {
    console.warn(`[Redis] Error setting key "${key}":`, error);
    return false;
  }
}

/**
 * Safe DELETE helper.
 */
export async function redisDelete(key: string): Promise<boolean> {
  const client = getRedisClient();
  if (!client) return false;

  try {
    await client.del(key);
    return true;
  } catch (error) {
    console.warn(`[Redis] Error deleting key "${key}":`, error);
    return false;
  }
}

/**
 * Factory for creating a sliding-window rate limiter.
 * Falls back safely to allow all requests if Redis is unavailable.
 */
export function createRateLimiter(options: {
  tokens: number;
  window: `${number} ms` | `${number} s` | `${number} m` | `${number} h` | `${number} d`;
  prefix?: string;
}) {
  const client = getRedisClient();
  if (!client) {
    return {
      limit: async (_identifier: string) => ({
        success: true,
        limit: options.tokens,
        remaining: options.tokens,
        reset: Date.now() + 60000,
        pending: Promise.resolve(),
      }),
    };
  }

  const ratelimit = new Ratelimit({
    redis: client,
    limiter: Ratelimit.slidingWindow(options.tokens, options.window),
    prefix: options.prefix || '@rearvy/ratelimit',
    analytics: true,
  });

  return ratelimit;
}
