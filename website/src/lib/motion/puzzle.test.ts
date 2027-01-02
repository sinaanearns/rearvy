import test from "node:test";
import assert from "node:assert/strict";
import { puzzleAt, turns } from "./puzzle";
import { threeMovesSpot, reelSchema } from "./reel";
import { brief } from "./brief";
test("all seven catches preserve lattice, move the current slice and end solved", () => {
  assert.deepEqual(
    turns.map(([a, b, i, s, r]) => [a, b, "XYZ"[i], s, r * 90]),
    [
      [-1, 12, "Y", 0, 90],
      [12, 21, "Z", 1, -90],
      [21, 32, "X", 1, 90],
      [32, 46, "Y", 1, -90],
      [46, 54, "Z", 0, 90],
      [54, 65, "X", 0, -90],
      [65, 80, "Z", 1, 90],
    ],
  );
  for (const [a, b, i, s] of turns) {
    const before = puzzleAt(a),
      after = puzzleAt(b);
    assert.equal(new Set(after.map((c) => c.pos.toString())).size, 27);
    assert.equal(before.filter((c) => c.pos[i] === s).length, 9);
    before.forEach((cube, k) =>
      assert.equal(
        cube.basis.toString() !== after[k].basis.toString(),
        cube.pos[i] === s,
      ),
    );
  }
  for (let f = 1; f <= 120; f++) {
    for (const cube of puzzleAt(f)) {
      for (const axis of cube.basis)
        assert.ok(Math.abs(Math.hypot(...axis) - 1) < 1e-5);
      if (f >= 80) {
        assert.equal(cube.pos.toString(), cube.home.toString());
        assert.equal(cube.basis.toString(), "1,0,0,0,1,0,0,0,1");
      }
    }
  }
});
test("local campaign uses the exact headline and non-looping landscape timing", () => {
  const settings = brief("/motion Rearvy Three Moves SaaS promo silent");
  assert.equal(settings.ratio, "16:9");
  assert.equal(settings.duration, 21);
  assert.ok(settings.mute && !settings.loop);
  assert.equal(threeMovesSpot().shots[0].title, "Think three moves ahead.");
});

test("four-second review is a single shot and a short film cannot bypass the normal storyboard rules", () => {
  const opener = threeMovesSpot(4);
  assert.equal(opener.treatment, "opener");
  assert.equal(opener.shots.length, 1);
  assert.equal(
    reelSchema.safeParse({ ...opener, treatment: undefined }).success,
    false,
  );
  assert.equal(
    reelSchema.safeParse({ ...threeMovesSpot(), treatment: "opener" }).success,
    false,
  );
});
