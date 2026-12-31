const test = require("node:test");
const assert = require("node:assert/strict");
const { validate, deviceFact } = require("./windows-perception.cjs");

test("Windows helper accepts only supported modes and bounded document signatures", () => {
  validate("ocr", Buffer.from("%PDF-1.7"));
  assert.throws(() => validate("speech", Buffer.alloc(70)));
  assert.throws(() => validate("ocr", Buffer.from("<html>")));
  assert.throws(() => validate("ocr", Buffer.alloc(20 * 1024 * 1024 + 1)));
  assert.throws(() => validate("unknown", Buffer.from("%PDF-")));
});

test("device queries use read-only local sources", async () => {
  for (const kind of ["date", "time", "memory", "storage"]) assert.ok(await deviceFact(kind));
  await assert.rejects(deviceFact("other"));
});
