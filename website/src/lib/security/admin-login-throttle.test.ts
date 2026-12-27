import assert from "node:assert/strict";
import test from "node:test";

import {
  clearAdminLoginFailures,
  getAdminLoginLock,
  lockForAdminFailedAttempts,
  reserveAdminLoginAttempt,
} from "./admin-login-throttle";

// Without Redis configured and outside production, the throttle uses its
// process-local store, which is what these tests exercise.
let clientCounter = 0;
function client() {
  clientCounter += 1;
  const ip = `203.0.113.${clientCounter}`;
  return { headers: { get: (name: string) => (name === "x-forwarded-for" ? ip : null) } as Headers };
}

test("locks for an hour after five failures and ten hours after ten", () => {
  assert.equal(lockForAdminFailedAttempts(4), null);
  assert.deepEqual(lockForAdminFailedAttempts(5), { level: "one-hour", durationSeconds: 3_600 });
  assert.deepEqual(lockForAdminFailedAttempts(10), { level: "ten-hours", durationSeconds: 36_000 });
});

test("a burst of concurrent sign-ins cannot outrun the five-guess allowance", async () => {
  const request = client();
  const now = Date.UTC(2026, 8, 23, 9, 0, 0);

  // 200 requests arrive together, before any of them has been answered.
  const results = await Promise.all(
    Array.from({ length: 200 }, () => reserveAdminLoginAttempt(request, now))
  );
  const compared = results.filter((result) => result.status === "ready");
  const refused = results.filter((result) => result.status === "locked");

  assert.equal(compared.length, 5, "only five passwords may be compared");
  assert.equal(refused.length, 195);
});

test("a later burst cannot replace the ten-hour lock with a one-hour lock", async () => {
  const request = client();
  const start = Date.UTC(2026, 8, 23, 9, 0, 0);

  // A concurrent burst pushes the counter past ten before any lock is visible.
  await Promise.all(
    Array.from({ length: 30 }, () => reserveAdminLoginAttempt(request, start))
  );
  const locked = await getAdminLoginLock(request, start);
  assert.equal(locked.status === "locked" && locked.level, "ten-hours");

  // A second burst keeps counting; its one-hour policy must not win.
  await Promise.all(
    Array.from({ length: 30 }, () => reserveAdminLoginAttempt(request, start))
  );

  const afterBurst = await getAdminLoginLock(request, start);
  assert.equal(afterBurst.status === "locked" && afterBurst.level, "ten-hours");

  // Still locked an hour later, which a one-hour lock would not be.
  const anHourLater = start + 61 * 60 * 1_000;
  const later = await getAdminLoginLock(request, anHourLater);
  assert.equal(later.status === "locked" && later.level, "ten-hours");
});

test("a successful sign-in clears the allowance", async () => {
  const request = client();
  const now = Date.UTC(2026, 8, 23, 9, 0, 0);

  for (let attempt = 0; attempt < 4; attempt += 1) {
    assert.equal((await reserveAdminLoginAttempt(request, now)).status, "ready");
  }
  await clearAdminLoginFailures(request);

  // The counter restarts, so the operator is not locked out by old typos.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    assert.equal((await reserveAdminLoginAttempt(request, now)).status, "ready");
  }
  assert.equal((await reserveAdminLoginAttempt(request, now)).status, "locked");
});
