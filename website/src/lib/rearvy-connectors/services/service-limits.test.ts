import assert from "node:assert/strict";
import test, { describe } from "node:test";

import {
  consumeServiceCallLimits,
  readServiceCooldown,
  recordServiceCooldown,
} from "./service-limits";

/**
 * These run against the process-local backend: the test environment has no
 * Upstash credentials, exactly like local development. The distributed path
 * uses the same Upstash limiter as the public API.
 */

const START = Date.parse("2026-09-25T10:00:00Z");
let serial = 0;
const uniqueListing = () => `listing_${Date.now()}_${serial++}`;

describe("service call limits", () => {
  test("one shared key's limit applies across every user who calls it", async () => {
    const listingId = uniqueListing();
    const shared = { perMinute: 4, perDay: null };

    const verdicts = [];
    for (const userId of ["u1", "u2", "u3", "u4", "u5"]) {
      verdicts.push(await consumeServiceCallLimits({ listingId, userId, shared, user: null, now: START }));
    }

    assert.deepEqual(
      verdicts.map((verdict) => verdict.allowed),
      [true, true, true, true, false],
      "the fifth call in the minute is refused whoever makes it"
    );
    const refused = verdicts[4];
    assert.equal(!refused.allowed && refused.scope, "service");
    assert.ok(!refused.allowed && refused.retryAfterSeconds > 0 && refused.retryAfterSeconds <= 60);
  });

  test("a user's plan limit stops that user without touching others", async () => {
    const listingId = uniqueListing();
    const user = { perMinute: 2, perDay: null };

    assert.equal((await consumeServiceCallLimits({ listingId, userId: "alice", shared: null, user, now: START })).allowed, true);
    assert.equal((await consumeServiceCallLimits({ listingId, userId: "alice", shared: null, user, now: START })).allowed, true);
    const third = await consumeServiceCallLimits({ listingId, userId: "alice", shared: null, user, now: START });
    assert.equal(third.allowed, false);
    assert.equal(!third.allowed && third.scope, "user");

    assert.equal((await consumeServiceCallLimits({ listingId, userId: "bob", shared: null, user, now: START })).allowed, true);
  });

  test("a user at their own limit does not spend the shared budget", async () => {
    const listingId = uniqueListing();
    const shared = { perMinute: 2, perDay: null };
    const user = { perMinute: 1, perDay: null };

    await consumeServiceCallLimits({ listingId, userId: "alice", shared, user, now: START });
    const blockedAlice = await consumeServiceCallLimits({ listingId, userId: "alice", shared, user, now: START });
    assert.equal(!blockedAlice.allowed && blockedAlice.scope, "user");

    const bob = await consumeServiceCallLimits({ listingId, userId: "bob", shared, user, now: START });
    assert.equal(bob.allowed, true, "Alice's refused call must not have consumed shared capacity");
  });

  test("a daily limit resets only after a day", async () => {
    const listingId = uniqueListing();
    const shared = { perMinute: null, perDay: 1 };
    assert.equal((await consumeServiceCallLimits({ listingId, userId: "u", shared, user: null, now: START })).allowed, true);
    const later = await consumeServiceCallLimits({ listingId, userId: "u", shared, user: null, now: START + 3_600_000 });
    assert.equal(later.allowed, false);
    assert.ok(!later.allowed && later.retryAfterSeconds > 3_600);
  });

  test("no declared limits means no Rearvy-side limit", async () => {
    const listingId = uniqueListing();
    for (let index = 0; index < 50; index += 1) {
      const verdict = await consumeServiceCallLimits({
        listingId,
        userId: "u",
        shared: { perMinute: null, perDay: null },
        user: null,
        now: START,
      });
      assert.equal(verdict.allowed, true);
    }
  });
});

describe("Retry-After cooldowns", () => {
  test("a service-wide cooldown applies to every user until it expires", async () => {
    const listingId = uniqueListing();
    const until = await recordServiceCooldown({ listingId, userId: "u1", scope: "service", retryAfterSeconds: 30, now: START });
    assert.equal(until, START + 30_000);
    assert.equal(await readServiceCooldown({ listingId, userId: "u2", now: START + 10_000 }), START + 30_000);
    assert.equal(await readServiceCooldown({ listingId, userId: "u2", now: START + 30_001 }), null);
  });

  test("a user cooldown applies only to that user", async () => {
    const listingId = uniqueListing();
    await recordServiceCooldown({ listingId, userId: "alice", scope: "user", retryAfterSeconds: 60, now: START });
    assert.equal(await readServiceCooldown({ listingId, userId: "alice", now: START + 1_000 }), START + 60_000);
    assert.equal(await readServiceCooldown({ listingId, userId: "bob", now: START + 1_000 }), null);
  });

  test("a later, shorter Retry-After never shortens an existing cooldown", async () => {
    const listingId = uniqueListing();
    await recordServiceCooldown({ listingId, userId: "u", scope: "service", retryAfterSeconds: 120, now: START });
    await recordServiceCooldown({ listingId, userId: "u", scope: "service", retryAfterSeconds: 5, now: START + 1_000 });
    assert.equal(await readServiceCooldown({ listingId, userId: "u", now: START + 60_000 }), START + 120_000);
  });

  test("cooldowns are capped at a day", async () => {
    const listingId = uniqueListing();
    const until = await recordServiceCooldown({
      listingId,
      userId: "u",
      scope: "service",
      retryAfterSeconds: 10 * 86_400,
      now: START,
    });
    assert.equal(until, START + 86_400_000);
  });
});
