import assert from "node:assert/strict";
import test from "node:test";
import { buildOperatingProfile } from "./operating-profile.ts";

const memory = (content: string, memory_type: string, importance = 5, extra: Record<string, unknown> = {}) => ({
  content,
  memory_type,
  importance,
  is_active: true,
  ...extra,
});

test("preferences and decisions are sorted into rules, voice and priorities", () => {
  const profile = buildOperatingProfile([
    memory("Quotes over $5k require my sign-off", "decision", 9),
    memory("Keep Slack updates concise, action items at the top", "preference", 8),
    memory("Close the Q4 enterprise pipeline", "goal", 7),
    memory("Likes oat milk", "preference", 2),
  ]);
  assert.deepEqual(profile.sections.rules, ["Quotes over $5k require my sign-off"]);
  assert.deepEqual(profile.sections.voice, ["Keep Slack updates concise, action items at the top"]);
  assert.deepEqual(profile.sections.priorities, ["Close the Q4 enterprise pipeline"]);
  assert.deepEqual(profile.sections.preferences, ["Likes oat milk"]);
  assert.equal(profile.memoryCount, 4);
  assert.match(profile.text, /Standing rules:\n- Quotes over \$5k/);
});

test("facts, device profile entries, inactive and secret-looking memories are left out", () => {
  const profile = buildOperatingProfile([
    memory("Works from Berlin", "fact"),
    memory("Profile: Browser = Firefox", "preference"),
    memory("Always CC the team", "preference", 5, { tags: ["profile-software"] }),
    memory("Never send on Fridays", "preference", 5, { is_active: false }),
    memory("Prefers terse replies. api_key = sk-live-abcdefghijklmnop1234", "preference"),
    { content: 42, memory_type: "preference" },
  ]);
  assert.equal(profile.memoryCount, 0);
  assert.equal(profile.text, "");
});

test("duplicates collapse, sections are capped and higher importance wins", () => {
  const many = Array.from({ length: 20 }, (_, index) => memory(`Always check item ${index}`, "decision", index));
  many.push(memory("always check item 19", "decision", 1));
  const profile = buildOperatingProfile(many);
  assert.equal(profile.sections.rules.length, 8);
  assert.equal(profile.sections.rules[0], "Always check item 19");
  assert.equal(new Set(profile.sections.rules.map(line => line.toLowerCase())).size, 8);
});

test("the rendered text stays within the size budget", () => {
  const long = "never ".repeat(60);
  const profile = buildOperatingProfile(Array.from({ length: 30 }, (_, index) => memory(`${long}${index}`, "decision", index)));
  assert.ok(profile.text.length <= 2_500);
});
