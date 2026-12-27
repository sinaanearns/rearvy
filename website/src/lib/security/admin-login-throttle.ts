import { createHash } from "node:crypto";
import { getRedisClient } from "@/lib/redis";

const ONE_HOUR_SECONDS = 60 * 60;
const TEN_HOURS_SECONDS = 10 * ONE_HOUR_SECONDS;
const FAILURE_WINDOW_SECONDS = TEN_HOURS_SECONDS;
const SHORT_LOCK_AFTER_FAILURES = 5;
const LONG_LOCK_AFTER_FAILURES = 10;

type AdminLoginRequestLike = {
  headers: Pick<Headers, "get">;
};

export type AdminLoginLockLevel = "one-hour" | "ten-hours";

export type AdminLoginLockPolicy = {
  level: AdminLoginLockLevel;
  durationSeconds: number;
};

export type AdminLoginLockStatus =
  | { status: "ready" }
  | {
      status: "locked";
      level: AdminLoginLockLevel;
      retryAfterSeconds: number;
    }
  | { status: "unavailable" };

type StoredAdminLoginLock = {
  until: number;
  level: AdminLoginLockLevel;
};

type MemoryFailureRecord = {
  count: number;
  expiresAt: number;
};

const memoryFailures = new Map<string, MemoryFailureRecord>();
const memoryLocks = new Map<string, StoredAdminLoginLock>();

/**
 * Progressive lockout policy for the operator-only login form:
 * five failed attempts lock a client for one hour; ten failures in the same
 * ten-hour window lock it for ten hours.
 */
export function lockForAdminFailedAttempts(
  failedAttempts: number
): AdminLoginLockPolicy | null {
  if (failedAttempts >= LONG_LOCK_AFTER_FAILURES) {
    return { level: "ten-hours", durationSeconds: TEN_HOURS_SECONDS };
  }

  if (failedAttempts >= SHORT_LOCK_AFTER_FAILURES) {
    return { level: "one-hour", durationSeconds: ONE_HOUR_SECONDS };
  }

  return null;
}

function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

function hashedClientIdentifier(request: AdminLoginRequestLike): string {
  const forwardedFor = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const realIp = request.headers.get("x-real-ip")?.trim();
  const identifier = forwardedFor || realIp || "unknown-client";

  return createHash("sha256").update(identifier.slice(0, 128)).digest("hex").slice(0, 32);
}

function storageKeys(request: AdminLoginRequestLike) {
  const clientId = hashedClientIdentifier(request);
  const prefix = `rearvy:admin-login:${clientId}`;
  return {
    failures: `${prefix}:failures`,
    lock: `${prefix}:lock`,
  };
}

function retryAfterSeconds(until: number, now: number): number {
  return Math.max(1, Math.ceil((until - now) / 1_000));
}

function parseStoredLock(value: unknown): StoredAdminLoginLock | null {
  const parsed =
    typeof value === "string"
      ? (() => {
          try {
            return JSON.parse(value) as unknown;
          } catch {
            return null;
          }
        })()
      : value;

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;

  const candidate = parsed as Partial<StoredAdminLoginLock>;
  if (
    typeof candidate.until !== "number" ||
    !Number.isFinite(candidate.until) ||
    (candidate.level !== "one-hour" && candidate.level !== "ten-hours")
  ) {
    return null;
  }

  return { until: candidate.until, level: candidate.level };
}

function lockStatus(lock: StoredAdminLoginLock, now: number): AdminLoginLockStatus {
  return {
    status: "locked",
    level: lock.level,
    retryAfterSeconds: retryAfterSeconds(lock.until, now),
  };
}

function readMemoryLock(key: string, now: number): AdminLoginLockStatus {
  const lock = memoryLocks.get(key);
  if (!lock) return { status: "ready" };

  if (lock.until <= now) {
    memoryLocks.delete(key);
    return { status: "ready" };
  }

  return lockStatus(lock, now);
}

/**
 * Reads a per-client lock. Production requires the shared Redis store so the
 * lockout is honored across function instances; local development has a
 * process-local fallback so the admin console remains usable offline.
 */
export async function getAdminLoginLock(
  request: AdminLoginRequestLike,
  now = Date.now()
): Promise<AdminLoginLockStatus> {
  const keys = storageKeys(request);
  const redis = getRedisClient();

  if (!redis) {
    return isProduction() ? { status: "unavailable" } : readMemoryLock(keys.lock, now);
  }

  try {
    const lock = parseStoredLock(await redis.get<StoredAdminLoginLock>(keys.lock));
    if (!lock || lock.until <= now) {
      if (lock) await redis.del(keys.lock);
      return { status: "ready" };
    }

    return lockStatus(lock, now);
  } catch {
    return { status: "unavailable" };
  }
}

/**
 * A longer lock must never be replaced by a shorter one. Without this, a burst
 * that trips the ten-hour lock keeps counting and writes the one-hour lock
 * over it moments later.
 */
function strongerLock(
  existing: StoredAdminLoginLock | null,
  next: StoredAdminLoginLock
): StoredAdminLoginLock {
  return existing && existing.until >= next.until ? existing : next;
}

function recordMemoryFailure(
  keys: ReturnType<typeof storageKeys>,
  now: number
): AdminLoginLockStatus & { attempts?: number } {
  const existing = memoryFailures.get(keys.failures);
  const previousCount = existing && existing.expiresAt > now ? existing.count : 0;
  const failedAttempts = previousCount + 1;
  // The counter is kept for the whole failure window, including after a
  // ten-hour lock: resetting it here would let the next failures write a
  // one-hour lock over that lock.
  memoryFailures.set(keys.failures, {
    count: failedAttempts,
    expiresAt: now + FAILURE_WINDOW_SECONDS * 1_000,
  });

  const policy = lockForAdminFailedAttempts(failedAttempts);
  if (!policy) return { status: "ready", attempts: failedAttempts };

  const lock = strongerLock(memoryLocks.get(keys.lock) ?? null, {
    until: now + policy.durationSeconds * 1_000,
    level: policy.level,
  });
  memoryLocks.set(keys.lock, lock);

  return { ...lockStatus(lock, now), attempts: failedAttempts };
}

/** Records a failed password attempt and returns the resulting lock status. */
export async function recordFailedAdminLogin(
  request: AdminLoginRequestLike,
  now = Date.now()
): Promise<AdminLoginLockStatus & { attempts?: number }> {
  const keys = storageKeys(request);
  const redis = getRedisClient();

  if (!redis) {
    return isProduction() ? { status: "unavailable" } : recordMemoryFailure(keys, now);
  }

  try {
    const failedAttempts = await redis.incr(keys.failures);
    if (failedAttempts === 1) {
      await redis.expire(keys.failures, FAILURE_WINDOW_SECONDS);
    }

    const policy = lockForAdminFailedAttempts(failedAttempts);
    if (!policy) return { status: "ready", attempts: failedAttempts };

    // The counter is deliberately kept after a lock is written. Clearing it
    // would restart counting at one, and the next five failures would replace
    // a ten-hour lock with a one-hour lock.
    const existing = parseStoredLock(await redis.get<StoredAdminLoginLock>(keys.lock));
    const lock = strongerLock(existing && existing.until > now ? existing : null, {
      until: now + policy.durationSeconds * 1_000,
      level: policy.level,
    });
    await redis.set(keys.lock, lock, {
      ex: Math.max(1, Math.ceil((lock.until - now) / 1_000)),
    });

    return { ...lockStatus(lock, now), attempts: failedAttempts };
  } catch {
    return { status: "unavailable" };
  }
}

/**
 * Reserves one attempt before the password is compared.
 *
 * Reading the lock and counting the failure afterwards leaves a window where
 * every request already in flight has its password checked: a burst from one
 * client got hundreds of guesses against the five-per-hour policy. Counting
 * first (an atomic INCR) means concurrent requests consume the allowance
 * whether they turn out to be right or wrong, and a successful sign-in clears
 * the counter.
 */
export async function reserveAdminLoginAttempt(
  request: AdminLoginRequestLike,
  now = Date.now()
): Promise<AdminLoginLockStatus> {
  const active = await getAdminLoginLock(request, now);
  if (active.status !== "ready") return active;

  const reserved = await recordFailedAdminLogin(request, now);
  if (reserved.status === "unavailable") return reserved;

  // The attempt that reaches the threshold writes the lock but is still
  // compared, so the policy stays "five guesses, then an hour". Anything
  // beyond it — including requests racing in the same burst — is refused
  // before the password is looked at.
  if (
    reserved.status === "locked" &&
    (reserved.attempts ?? Number.POSITIVE_INFINITY) > SHORT_LOCK_AFTER_FAILURES
  ) {
    return { status: "locked", level: reserved.level, retryAfterSeconds: reserved.retryAfterSeconds };
  }

  return { status: "ready" };
}

/** Clears the failure counter after a successful administrator sign-in. */
export async function clearAdminLoginFailures(request: AdminLoginRequestLike): Promise<void> {
  const keys = storageKeys(request);
  const redis = getRedisClient();

  if (!redis) {
    if (!isProduction()) {
      memoryFailures.delete(keys.failures);
      memoryLocks.delete(keys.lock);
    }
    return;
  }

  try {
    await redis.del(keys.failures, keys.lock);
  } catch {
    // A successful sign-in remains valid even if the non-critical reset fails.
  }
}
