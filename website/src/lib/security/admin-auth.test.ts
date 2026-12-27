import assert from "node:assert/strict";
import test from "node:test";
import {
  ADMIN_SESSION_COOKIE,
  createAdminSessionToken,
  isAdminRequestAuthorized,
} from "./admin-auth";
import { lockForAdminFailedAttempts } from "./admin-login-throttle";

function request(headers: Record<string, string>): { headers: Headers } {
  return { headers: new Headers(headers) };
}

function withAdminEnvironment(
  environment: Record<"ADMIN_SECRET" | "NODE_ENV", string | undefined>,
  callback: () => void
) {
  const mutableEnvironment = process.env as Record<string, string | undefined>;
  const previous = mutableEnvironment.ADMIN_SECRET;
  const previousNodeEnv = mutableEnvironment.NODE_ENV;

  if (environment.ADMIN_SECRET === undefined) delete mutableEnvironment.ADMIN_SECRET;
  else mutableEnvironment.ADMIN_SECRET = environment.ADMIN_SECRET;

  if (environment.NODE_ENV === undefined) delete mutableEnvironment.NODE_ENV;
  else mutableEnvironment.NODE_ENV = environment.NODE_ENV;

  try {
    callback();
  } finally {
    if (previous === undefined) delete mutableEnvironment.ADMIN_SECRET;
    else mutableEnvironment.ADMIN_SECRET = previous;

    if (previousNodeEnv === undefined) delete mutableEnvironment.NODE_ENV;
    else mutableEnvironment.NODE_ENV = previousNodeEnv;
  }
}

test("admin auth fails closed when ADMIN_SECRET is not configured", () => {
  withAdminEnvironment({ ADMIN_SECRET: undefined, NODE_ENV: "production" }, () => {
    assert.equal(createAdminSessionToken(), null);
    assert.equal(isAdminRequestAuthorized(request({})), false);
  });
});

test("admin auth accepts a signed HTTP-only session for a production secret", () => {
  const configuredSecret = "production-admin-secret-0123456789-abcd";
  const now = 1_700_000_000_000;

  withAdminEnvironment({ ADMIN_SECRET: configuredSecret, NODE_ENV: "production" }, () => {
    const sessionToken = createAdminSessionToken(now);
    assert.ok(sessionToken);
    assert.equal(
      isAdminRequestAuthorized(
        request({ cookie: `${ADMIN_SESSION_COOKIE}=${sessionToken}` }),
        now
      ),
      true
    );
    assert.equal(
      isAdminRequestAuthorized(request({ authorization: `Bearer ${configuredSecret}` }), now),
      false
    );
  });
});

test("admin auth permits the configured localhost secret outside production", () => {
  const now = 1_700_000_000_000;

  withAdminEnvironment({ ADMIN_SECRET: "Eearvymy", NODE_ENV: "development" }, () => {
    const sessionToken = createAdminSessionToken(now);
    assert.ok(sessionToken);
    assert.equal(
      isAdminRequestAuthorized(
        request({ cookie: `${ADMIN_SESSION_COOKIE}=${sessionToken}` }),
        now
      ),
      true
    );
  });
});

test("admin auth rejects a weak production secret", () => {
  withAdminEnvironment({ ADMIN_SECRET: "short-secret", NODE_ENV: "production" }, () => {
    assert.equal(createAdminSessionToken(), null);
    assert.equal(isAdminRequestAuthorized(request({})), false);
  });
});

test("admin auth rejects an expired session", () => {
  const now = 1_700_000_000_000;

  withAdminEnvironment(
    { ADMIN_SECRET: "production-admin-secret-0123456789-abcd", NODE_ENV: "production" },
    () => {
      const sessionToken = createAdminSessionToken(now);
      assert.ok(sessionToken);
      assert.equal(
        isAdminRequestAuthorized(
          request({ cookie: `${ADMIN_SESSION_COOKIE}=${sessionToken}` }),
          now + 8 * 60 * 60 * 1_000 + 1
        ),
        false
      );
    }
  );
});

test("admin lockout policy starts at one hour and escalates to ten hours", () => {
  assert.equal(lockForAdminFailedAttempts(4), null);
  assert.deepEqual(lockForAdminFailedAttempts(5), {
    level: "one-hour",
    durationSeconds: 60 * 60,
  });
  assert.deepEqual(lockForAdminFailedAttempts(10), {
    level: "ten-hours",
    durationSeconds: 10 * 60 * 60,
  });
});
