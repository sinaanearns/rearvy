const assert = require("node:assert/strict");
const test = require("node:test");

const {
  isExplicitlyEnabled,
} = require("./runtime-feature-flags.cjs");

test("runtime features stay disabled unless explicitly enabled", () => {
  for (const value of [undefined, null, "", "0", "false", "no", "off", "unexpected"]) {
    assert.equal(isExplicitlyEnabled(value), false, `expected ${String(value)} to be disabled`);
  }
});

test("runtime features accept explicit enable values", () => {
  for (const value of ["1", "true", "TRUE", "yes", "on", "  On  "]) {
    assert.equal(isExplicitlyEnabled(value), true, `expected ${value} to be enabled`);
  }
});
