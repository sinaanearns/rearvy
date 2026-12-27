import assert from "node:assert/strict";
import test from "node:test";
import { act, createElement } from "react";
import { withDom } from "@/app/dictation-overlay/notch/notch-test-support";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const previousCssLoader = require.extensions[".css"];
require.extensions[".css"] = module => { module.exports = {}; };
let MariaSlideshow: typeof import("./maria-slideshow").MariaSlideshow;
try {
  ({ MariaSlideshow } = require("./maria-slideshow"));
} finally {
  if (previousCssLoader) require.extensions[".css"] = previousCssLoader;
  else delete require.extensions[".css"];
}

const slides = [
  { title: "Talk", content: createElement("p", null, "Voice example") },
  { title: "Zoom", content: createElement("p", null, "Meeting transcript") },
  { title: "Music", content: createElement("p", null, "Playing music"), alert: createElement("p", null, "Website down"), persistent: createElement("p", { id: "music-player" }, "Music player") },
];

test("shared playback exposes distinct controls for partner examples", async () => {
  await withDom(async ({ document, render }) => {
    await render(createElement(MariaSlideshow, { slides, label: "Partner workflow", controlName: "partner" }));
    assert.ok(document.querySelector('[aria-label="Partner workflow"]'));
    assert.ok(document.querySelector('[aria-label="Next partner slide"]'));
    assert.equal(document.querySelector('[aria-label="Next Maria slide"]'), null);
  });
});

test("manual and keyboard navigation preserve all scenes without toggle or playback controls", async () => {
  await withDom(async ({ document, window, render }) => {
    await render(createElement(MariaSlideshow, { slides }));
    const click = async (label: string) => {
      const button = document.querySelector(`button[aria-label="${label}"]`);
      assert.ok(button);
      await act(async () => { (button as unknown as { click(): void }).click(); });
    };
    assert.equal(document.querySelector('[aria-label="1 of 3: Talk"]')?.hasAttribute("hidden"), false);
    await click("Next Maria slide");
    assert.equal(document.querySelector('[aria-label="2 of 3: Zoom"]')?.hasAttribute("hidden"), false);
    const carousel = document.querySelector('[aria-roledescription="carousel"]')!;
    await act(async () => { carousel.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    assert.equal(Array.from(document.querySelectorAll("button")).some(button => /Show alert|Show music|Play Maria|Pause Maria/.test(button.textContent + " " + button.getAttribute("aria-label"))), false);
    await click("Next Maria slide");
    assert.equal(document.querySelector('[aria-label="1 of 3: Talk"]')?.hasAttribute("hidden"), false);
    assert.ok(document.querySelector('[aria-label="Show Talk"][aria-current="true"]'));
  });
});

test("quick playback loops, crossfades the alert, continues on hover, and cleans up timers", async () => {
  await withDom(async ({ document, window, render }) => {
    const timers = new Map<number, { run: () => void; delay: number }>();
    let id = 0;
    Object.defineProperty(window, "setTimeout", { configurable: true, value: (run: () => void, delay: number) => { timers.set(++id, { run, delay }); return id; } });
    Object.defineProperty(window, "clearTimeout", { configurable: true, value: (timer: number) => timers.delete(timer) });
    Object.defineProperty(window, "IntersectionObserver", { configurable: true, value: class {
      constructor(private callback: (entries: Array<{ isIntersecting: boolean }>) => void) {}
      observe() { this.callback([{ isIntersecting: true }]); }
      disconnect() {}
    } });
    await render(createElement(MariaSlideshow, { slides }));
    const tick = async (delay: number) => {
      const timer = Array.from(timers.values()).find(timer => timer.delay === delay);
      assert.ok(timer, `A ${delay}ms timer should be active`);
      await act(async () => { timer.run(); });
    };
    await tick(6000);
    await tick(6000);
    assert.match(document.querySelector('[aria-label="3 of 3: Music"] div[aria-hidden="false"]')!.textContent!, /Playing music/);
    const player = document.querySelector("#music-player");
    await tick(2200);
    assert.equal(document.querySelector("#music-player"), player, "The music player stays mounted during the alert transition");
    assert.match(document.querySelector('[aria-label="3 of 3: Music"] div[aria-hidden="false"]')!.textContent!, /Website down/);
    await act(async () => { document.querySelector('[aria-roledescription="carousel"]')!.dispatchEvent(new window.MouseEvent("mouseover", { bubbles: true })); });
    assert.ok(timers.size > 0, "Hover must not interrupt the looping preview");
    await tick(6000);
    assert.equal(document.querySelector('[aria-label="1 of 3: Talk"]')?.hasAttribute("hidden"), false);
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    await act(async () => { document.dispatchEvent(new window.Event("visibilitychange")); });
    assert.equal(timers.size, 0);
    await render(null);
    assert.equal(timers.size, 0);
  });
});

test("reduced motion leaves slides manually selectable without autoplay", async () => {
  await withDom(async ({ document, window, render }) => {
    Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }) });
    await render(createElement(MariaSlideshow, { slides }));
    assert.equal(document.querySelector('[aria-label="Pause Maria slideshow"]'), null);
    const next = document.querySelector('[aria-label="Next Maria slide"]')!;
    await act(async () => { (next as unknown as { click(): void }).click(); });
    assert.equal(document.querySelector('[aria-label="2 of 3: Zoom"]')?.hasAttribute("hidden"), false);
  });
});
