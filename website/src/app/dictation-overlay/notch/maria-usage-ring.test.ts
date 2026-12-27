import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { act, createElement } from "react";
import type { DailyAiUsage, DailyAiUsageState } from "@/lib/chat/daily-ai-usage";
import { fireEvent, withDom } from "./notch-test-support";

// Radix chooses its browser layout effect at module load. Load after the test DOM exists.
const require = createRequire(import.meta.url);
const loadRing = () => (require("./maria-usage-ring") as typeof import("./maria-usage-ring")).MariaUsageRing;

const usage: DailyAiUsage = {
  status: "limited", unit: "requests", limit: 10, used: 3, remaining: 7,
  resetAt: Date.parse("2026-10-05T00:00:00Z"), measuredAt: Date.parse("2026-10-04T12:00:00Z"),
  exhaustedBy: null, sharedLimited: false, remainingTokens: null,
};

test("the hover countdown ticks, survives closing, and refreshes once at zero", async t => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const timers = new Map<number, () => void>();
  let nextTimer = 0;
  t.mock.method(globalThis, "setInterval", (callback: () => void) => {
    const id = ++nextTimer;
    timers.set(id, callback);
    return id;
  });
  t.mock.method(globalThis, "clearInterval", (id: number) => { timers.delete(id); });
  await withDom(async ({ document, window, render }) => {
    const MariaUsageRing = loadRing();
    let refreshes = 0;
    await render(createElement(MariaUsageRing, {
      state: { status: "ready", usage: { ...usage, measuredAt: usage.resetAt - 3_661_000 } },
      onRefresh: () => { refreshes++; }, timeZone: "UTC",
    }));
    assert.equal(timers.size, 0, "idle rings do not run a countdown timer");
    await act(async () => { document.querySelector("button")!.focus(); });
    const countdown = () => document.querySelector("[data-usage-countdown]")!.textContent;
    assert.equal(countdown(), "1h01m01s");
    now = 1000;
    await act(async () => { for (const tick of timers.values()) tick(); });
    assert.equal(countdown(), "1h01m00s");
    await act(async () => { fireEvent(window, document.querySelector("button")!, "KeyboardEvent", "keydown", { key: "Escape" }); });
    assert.equal(timers.size, 0);
    now = 61_000;
    await act(async () => { document.querySelector("button")!.click(); });
    assert.equal(countdown(), "1h00m00s", "reopening does not restart the countdown");
    const beforeReset = refreshes;
    now = 3_661_000;
    await act(async () => { for (const tick of timers.values()) { tick(); tick(); } });
    assert.equal(countdown(), "…");
    assert.equal(refreshes, beforeReset + 1);
    await render(createElement(MariaUsageRing, { state: { status: "unavailable" }, onRefresh: () => {} }));
    assert.equal(timers.size, 0, "invalid usage removes the timer");
    assert.equal(document.querySelector("[data-usage-countdown]"), null);
  });
});

test("the small green ring shows only a countdown on hover, inside the desktop hit-region host", async () => {
  await withDom(async ({ document, window, render }) => {
    const MariaUsageRing = loadRing();
    let refreshes = 0;
    await render(createElement("div", { "data-maria-usage-tooltip-host": true },
      createElement("div", { "data-clipped-panel": true }, createElement(MariaUsageRing, {
        state: { status: "ready", usage }, onRefresh: () => { refreshes++; }, timeZone: "Asia/Calcutta",
      })),
    ));
    const button = document.querySelector("button")!;
    assert.equal(button.getAttribute("aria-label"), "70% of daily AI allowance left");
    assert.equal(button.querySelector("circle[pathLength]")!.getAttribute("stroke-dasharray"), "70 100");
    await act(async () => {
      button.dispatchEvent(new window.PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    });
    const countdown = button.querySelector("svg [data-usage-countdown]")!;
    assert.ok(countdown, "the countdown is inside the circle's SVG");
    assert.match(countdown.textContent, /\d+h\d{2}m\d{2}s/);
    assert.equal(document.querySelector("[role='tooltip']"), null, "no hover bubble is rendered");
    assert.equal(button.querySelector("svg")!.getAttribute("width"), "48", "only the hovered ring expands for readable digits");
    assert.ok(refreshes > 0);
    await act(async () => { button.dispatchEvent(new window.PointerEvent("pointerout", { bubbles: true })); });
    assert.equal(button.querySelector("[data-usage-countdown]"), null);
    assert.equal(button.querySelector("svg")!.getAttribute("width"), "20");
  });
});

test("keyboard focus opens the reset countdown; Escape dismisses it", async () => {
  await withDom(async ({ document, window, render }) => {
    const MariaUsageRing = loadRing();
    await render(createElement(MariaUsageRing, { state: { status: "ready", usage }, onRefresh: () => {}, timeZone: "UTC" }));
    const button = document.querySelector("button")!;
    await act(async () => { button.focus(); });
    assert.match(button.getAttribute("aria-label")!, /Resets in/);
    assert.ok(button.querySelector("[data-usage-countdown]"));
    await act(async () => { fireEvent(window, button, "KeyboardEvent", "keydown", { key: "Escape" }); });
    assert.equal(button.querySelector("[data-usage-countdown]"), null);
  });
});

test("click can open usage on a touch screen and exhausted shared quota is shown as zero", async () => {
  await withDom(async ({ document, render }) => {
    const MariaUsageRing = loadRing();
    await render(createElement(MariaUsageRing, {
      state: { status: "ready", usage: { ...usage, remaining: 0, exhaustedBy: "shared", sharedLimited: true } },
      onRefresh: () => {}, timeZone: "UTC",
    }));
    const button = document.querySelector("button")!;
    await act(async () => { button.click(); });
    assert.match(button.getAttribute("aria-label")!, /^0% of daily AI allowance left/);
    assert.equal(button.querySelector("circle[pathLength]")!.getAttribute("stroke-dasharray"), "0 100");
    assert.ok(button.querySelector("svg [data-usage-countdown]"));
  });
});

test("loading, signed-out, offline and unmetered modes never draw a false full ring", async () => {
  await withDom(async ({ document, render }) => {
    const MariaUsageRing = loadRing();
    const states: DailyAiUsageState[] = [
      { status: "loading" }, { status: "signed-out" }, { status: "unavailable" },
      { status: "ready", usage: { status: "unmetered", unit: "requests", measuredAt: 0, resetAt: null, remainingTokens: null } },
    ];
    for (const state of states) {
      await render(createElement(MariaUsageRing, { state, onRefresh: () => {} }));
      assert.equal(document.querySelector("circle[pathLength]"), null);
      assert.doesNotMatch(document.querySelector("button")!.getAttribute("aria-label")!, /100%|unlimited/);
    }
  });
});
