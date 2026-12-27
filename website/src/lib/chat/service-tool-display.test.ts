import assert from "node:assert/strict";
import test from "node:test";

import {
  readServiceDisplay,
  SERVICE_DISPLAY_KEY,
  serviceStatusLabel,
  stripServiceDisplay,
  tagServiceDisplay,
  type ServiceDisplayBlock,
} from "./service-tool-display";

const BLOCK: ServiceDisplayBlock = {
  entries: [
    {
      role: "attempted",
      app_name: "App A",
      logo_url: "https://a.example/logo.png",
      tool_name: "Summarize",
      access: "free",
      status: "rate_limited",
      reason: "Free limit reached.",
      cost_label: null,
      resets_at: "2026-09-26T00:00:00.000Z",
    },
    {
      role: "used",
      app_name: "App C",
      logo_url: "https://c.example/logo.png",
      tool_name: "Summarize",
      access: "free",
      status: "succeeded",
      reason: "Selected because it supports this PDF and it has free capacity available.",
      cost_label: "No charge",
      resets_at: null,
    },
  ],
  suggestions: [
    {
      app_name: "App B",
      logo_url: "https://b.example/logo.png",
      tool_name: "Summarize",
      access: "credits",
      reason: "Recommended for your larger workload because it supports more requests.",
      cost_label: "about 3 credits, at most 4 credits",
      action: { kind: "choose", url: null },
    },
  ],
  invocation_ref: null,
};

test("round-trips a block and replaces anything a service put under the key", () => {
  const tagged = tagServiceDisplay({ summary: "ok", [SERVICE_DISPLAY_KEY]: { entries: [] } }, BLOCK);
  assert.deepEqual(readServiceDisplay(tagged), BLOCK);
  assert.deepEqual(stripServiceDisplay(tagged), { summary: "ok" });
});

test("drops unsafe links and logos instead of rendering them", () => {
  const read = readServiceDisplay({
    [SERVICE_DISPLAY_KEY]: {
      entries: [{ ...BLOCK.entries[1], logo_url: "javascript:alert(1)" }],
      suggestions: [
        { ...BLOCK.suggestions[0], logo_url: "http://b.example/logo.png", action: { kind: "upgrade", url: "//evil.example" } },
        { ...BLOCK.suggestions[0], action: { kind: "enable", url: "/apps?service=abc" } },
      ],
    },
  });
  assert.equal(read?.entries[0].logo_url, null);
  assert.equal(read?.suggestions[0].logo_url, null);
  assert.equal(read?.suggestions[0].action.url, null);
  assert.equal(read?.suggestions[1].action.url, "/apps?service=abc");
});

test("rejects entries with unknown statuses or missing names, and caps lengths", () => {
  const read = readServiceDisplay({
    [SERVICE_DISPLAY_KEY]: {
      entries: [
        { ...BLOCK.entries[1], status: "hacked" },
        { ...BLOCK.entries[1], app_name: "" },
        { ...BLOCK.entries[1], reason: "x".repeat(1_000) },
      ],
      suggestions: [],
    },
  });
  assert.equal(read?.entries.length, 1);
  assert.ok((read?.entries[0].reason.length ?? 0) <= 240);
  assert.equal(readServiceDisplay({ [SERVICE_DISPLAY_KEY]: { entries: [] } }), null);
  assert.equal(readServiceDisplay({ other: 1 }), null);
  assert.equal(readServiceDisplay(null), null);
});

test("accepts only a well-formed status reference", () => {
  const withRef = readServiceDisplay({ [SERVICE_DISPLAY_KEY]: { ...BLOCK, invocation_ref: "f".repeat(64) } });
  assert.equal(withRef?.invocation_ref, "f".repeat(64));
  const badRef = readServiceDisplay({ [SERVICE_DISPLAY_KEY]: { ...BLOCK, invocation_ref: "../etc" } });
  assert.equal(badRef?.invocation_ref, null);
});

test("status labels are short and human", () => {
  assert.equal(serviceStatusLabel("succeeded"), "Completed");
  assert.equal(serviceStatusLabel("rate_limited"), "Limit reached");
  assert.equal(serviceStatusLabel("uncertain"), "Unconfirmed");
});
