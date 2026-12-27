import assert from "node:assert/strict";
import test from "node:test";
import { normalizeScheduleProposalConfig } from "./schedule-proposal-chip";

test("normalizeScheduleProposalConfig handles JSON config", () => {
  const jsonStr = JSON.stringify({
    title: "Watch NVIDIA Hugging Face pricing",
    frequency: "daily",
    target: "https://huggingface.co/pricing",
    condition: "Notify if pricing drops",
  });

  const config = normalizeScheduleProposalConfig(jsonStr);
  assert.equal(config.title, "Watch NVIDIA Hugging Face pricing");
  assert.equal(config.frequency, "daily");
  assert.equal(config.target, "https://huggingface.co/pricing");
  assert.equal(config.condition, "Notify if pricing drops");
});

test("normalizeScheduleProposalConfig handles plain text fallback", () => {
  const config = normalizeScheduleProposalConfig("Watch NVIDIA Hugging Face pricing");
  assert.equal(config.title, "Watch NVIDIA Hugging Face pricing");
  assert.equal(config.frequency, "daily");
});
