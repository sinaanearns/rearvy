import assert from "node:assert/strict";
import test from "node:test";
import { act, createElement } from "react";
import { createRequire } from "node:module";
import { withDom } from "@/app/dictation-overlay/notch/notch-test-support";

const require = createRequire(import.meta.url);
const previous = require.extensions[".css"];
require.extensions[".css"] = module => { module.exports = {}; };
let SlavePromotionDemo: typeof import("./slave-promotion-demo").SlavePromotionDemo;
try { ({ SlavePromotionDemo } = require("./slave-promotion-demo")); }
finally {
  if (previous) require.extensions[".css"] = previous;
  else delete require.extensions[".css"];
}

test("campaign navigation separates credit approval from authorized publishing and labels results", async () => {
  await withDom(async ({ document, render }) => {
    await render(createElement(SlavePromotionDemo));
    const click = async (label: string) => {
      const button = document.querySelector(`button[aria-label="Show ${label}"]`);
      assert.ok(button);
      await act(async () => { (button as unknown as { click(): void }).click(); });
    };
    assert.match(document.body.textContent!, /Ask before buying AI credits/);
    await click("Credit request");
    assert.match(document.body.textContent!, /Buy credits · awaiting approval/);
    assert.match(document.body.textContent!, /demo balance/);
    const alternative = Array.from(document.querySelectorAll("button")).find(button => button.textContent === "Find alternative")!;
    await act(async () => { (alternative as unknown as { click(): void }).click(); });
    assert.equal(document.querySelector("[data-promotion-stage]")?.getAttribute("data-promotion-stage"), "2");
    assert.match(document.body.textContent!, /Recommended/);
    await click("Review and publish");
    assert.match(document.body.textContent!, /Continuing within your publishing instructions/);
    await click("Six-hour results");
    assert.match(document.body.textContent!, /Sample results/);
    assert.match(document.body.textContent!, /not measured results/);
    assert.match(document.body.textContent!, /100K/);
  });
});

test("visible campaign loops through all stages and releases timers in hidden tabs and on unmount", async () => {
  await withDom(async ({ document, window, render }) => {
    const timers = new Map<number, () => void>();
    let id = 0;
    Object.defineProperty(window, "setTimeout", { configurable: true, value: (run: () => void) => { timers.set(++id, run); return id; } });
    Object.defineProperty(window, "clearTimeout", { configurable: true, value: (timer: number) => timers.delete(timer) });
    Object.defineProperty(window, "IntersectionObserver", { configurable: true, value: class {
      constructor(private callback: (entries: Array<{ isIntersecting: boolean }>) => void) {}
      observe() { this.callback([{ isIntersecting: true }]); }
      disconnect() {}
    } });
    await render(createElement(SlavePromotionDemo));
    for (let stage = 1; stage <= 6; stage++) {
      assert.equal(timers.size, 1);
      const run = Array.from(timers.values())[0];
      await act(async () => { run(); });
      assert.equal(document.querySelector("[data-promotion-stage]")?.getAttribute("data-promotion-stage"), String(stage % 6));
    }
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    await act(async () => { document.dispatchEvent(new window.Event("visibilitychange")); });
    assert.equal(timers.size, 0);
    await render(null);
    assert.equal(timers.size, 0);
  });
});

test("reduced motion retains manual stages without automatic animation timers", async () => {
  await withDom(async ({ window, document, render }) => {
    let timers = 0;
    Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }) });
    Object.defineProperty(window, "setTimeout", { configurable: true, value: () => { timers++; return 1; } });
    await render(createElement(SlavePromotionDemo));
    const results = document.querySelector('[aria-label="Show Six-hour results"]')!;
    await act(async () => { (results as unknown as { click(): void }).click(); });
    assert.equal(document.querySelector("[data-promotion-stage]")?.getAttribute("data-promotion-stage"), "5");
    assert.equal(timers, 0);
  });
});
