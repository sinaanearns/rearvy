import assert from "node:assert/strict";
import test from "node:test";
import { formatCountdown } from "./scheduled-monitor-card";

test("formatCountdown handles null and invalid timestamps", () => {
  assert.equal(formatCountdown(null), "Not scheduled");
  assert.equal(formatCountdown(undefined), "Not scheduled");
  assert.equal(formatCountdown("invalid-date"), "Scheduled");
});

test("formatCountdown handles past timestamps", () => {
  const past = new Date(Date.now() - 60000).toISOString();
  assert.equal(formatCountdown(past), "Due shortly");
});

test("formatCountdown formats future minutes and hours", () => {
  const in30Mins = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  assert.equal(formatCountdown(in30Mins), "in 30m");

  const in3Hours = new Date(Date.now() + 3 * 3600 * 1000).toISOString();
  assert.equal(formatCountdown(in3Hours), "in 3h");

  const in2Days = new Date(Date.now() + 48 * 3600 * 1000).toISOString();
  assert.equal(formatCountdown(in2Days), "in 2d");
});
