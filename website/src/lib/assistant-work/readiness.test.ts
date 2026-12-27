import assert from "node:assert/strict";
import test from "node:test";

import type { Ability, TrustLevel } from "./autonomy";
import { assessReadiness, type ReadinessRow } from "./readiness";

function rows(levels: Partial<Record<Ability, [TrustLevel, number]>>): ReadinessRow[] {
  const all: Ability[] = ["place_call", "send_text", "take_note", "prepare_signature", "prepare_payment"];
  return all.map((ability) => ({
    ability,
    level: levels[ability]?.[0] ?? "suggest",
    recent: levels[ability]?.[1] ?? 0,
    ownerOnly: ability === "prepare_signature" || ability === "prepare_payment",
    approvalRate: null,
  }));
}

test("a new assistant has no track record", () => {
  const result = assessReadiness({ rows: rows({}), routineCount: 0 });
  assert.equal(result.stage, "just-started");
  assert.deepEqual(result.trustedFor, []);
  assert.equal(result.notEnoughHistory.length, 3);
});

test("routines or decisions move it to learning, not trusted", () => {
  assert.equal(assessReadiness({ rows: rows({}), routineCount: 3 }).stage, "learning");
  const result = assessReadiness({ rows: rows({ send_text: ["suggest", 8] }), routineCount: 0 });
  assert.equal(result.stage, "learning");
  assert.deepEqual(result.stillApproved, ["send_text"]);
});

test("earned abilities are supervised, and money and signatures never count", () => {
  const some = assessReadiness({ rows: rows({ take_note: ["autonomous", 0], send_text: ["review", 2] }), routineCount: 4 });
  assert.equal(some.stage, "supervised");
  assert.deepEqual(some.trustedFor, ["send_text", "take_note"]);

  const all = assessReadiness({
    rows: rows({ place_call: ["review", 0], send_text: ["review", 0], take_note: ["autonomous", 0] }),
    routineCount: 4,
  });
  assert.equal(all.stage, "trusted");
  assert.match(all.headline, /money and signatures/);
  assert.match(all.caveat, /judgment/);
});
