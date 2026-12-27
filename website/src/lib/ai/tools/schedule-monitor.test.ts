import assert from "node:assert/strict";
import test from "node:test";
import {
  resolveIntervalMinutes,
  buildDefaultObjective,
  ScheduleMonitorInputSchema,
} from "./schedule-monitor";

test("resolveIntervalMinutes translates preset frequencies to correct interval minutes and labels", () => {
  assert.deepEqual(resolveIntervalMinutes("hourly"), {
    intervalMinutes: 60,
    cadenceLabel: "Hourly",
  });
  assert.deepEqual(resolveIntervalMinutes("daily"), {
    intervalMinutes: 1440,
    cadenceLabel: "Daily",
  });
  assert.deepEqual(resolveIntervalMinutes("weekdays"), {
    intervalMinutes: 1440,
    cadenceLabel: "Weekdays",
  });
  assert.deepEqual(resolveIntervalMinutes("weekly"), {
    intervalMinutes: 10080,
    cadenceLabel: "Weekly",
  });
});

test("resolveIntervalMinutes handles custom intervals correctly", () => {
  assert.deepEqual(resolveIntervalMinutes("custom", 30), {
    intervalMinutes: 30,
    cadenceLabel: "Every 30m",
  });
  assert.deepEqual(resolveIntervalMinutes("custom", 120), {
    intervalMinutes: 120,
    cadenceLabel: "Every 2h",
  });
  assert.deepEqual(resolveIntervalMinutes("custom", 2880), {
    intervalMinutes: 2880,
    cadenceLabel: "Every 2 days",
  });
});

test("buildDefaultObjective creates structured mission objective", () => {
  const objective = buildDefaultObjective({
    title: "NVIDIA Hugging Face Pricing Watch",
    target: "https://huggingface.co/pricing",
    condition: "Notify if pricing drops below current rates",
    frequency: "daily",
  });

  assert.ok(objective.includes("NVIDIA Hugging Face Pricing Watch"));
  assert.ok(objective.includes("https://huggingface.co/pricing"));
  assert.ok(objective.includes("Notify if pricing drops below current rates"));
  assert.ok(objective.length >= 20);
});

test("ScheduleMonitorInputSchema validates title and defaults", () => {
  const parsed = ScheduleMonitorInputSchema.parse({
    title: "Watch Competitor SaaS Pricing",
  });

  assert.equal(parsed.title, "Watch Competitor SaaS Pricing");
  assert.equal(parsed.category, "web_watch");
  assert.equal(parsed.frequency, "daily");
  assert.deepEqual(parsed.channels, ["notifications", "chat"]);
  assert.equal(parsed.immediateRun, false);
});
