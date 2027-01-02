import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const { publishFile } = createRequire(import.meta.url)("../../../scripts/motion-publish.cjs") as {
  publishFile(from: string, to: string, rename: (from: string, to: string) => void): void;
};

test("publication retries temporary locks on the same atomic rename", () => {
  const locks = ["EPERM", "EACCES", "EBUSY"];
  let attempts = 0;
  publishFile("partial", "video.mp4", (from, to) => {
    assert.deepEqual([from, to], ["partial", "video.mp4"]);
    const code = locks[attempts++];
    if (code) throw Object.assign(new Error(), { code });
  });
  assert.equal(attempts, 4);
});

test("publication preserves permanent errors and bounds lock retries", () => {
  for (const [code, limit] of [["ENOSPC", 1], ["ENOENT", 1], ["EBUSY", 7]] as const) {
    let attempts = 0;
    const error = Object.assign(new Error(), { code });
    assert.throws(() => publishFile("status.tmp", "status.json", () => {
      attempts++;
      throw error;
    }), (caught) => caught === error);
    assert.equal(attempts, limit);
  }
});
