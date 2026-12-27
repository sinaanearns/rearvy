import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

/** Runs the real service worker file against a fake worker scope. */
function loadWorker(cachedUrls: string[]) {
  const listeners: Record<string, (event: unknown) => void> = {};
  const cache = new Map(cachedUrls.map((url) => [url, new Response(`cached:${url}`)]));
  const scope = {
    location: new URL("http://localhost:3000/rearvy-sw.js"),
    addEventListener: (type: string, handler: (event: unknown) => void) => { listeners[type] = handler; },
    skipWaiting: () => Promise.resolve(),
    clients: { claim: () => Promise.resolve() },
  };
  const sandbox = {
    self: scope,
    caches: {
      open: async () => ({ cache, addAll: async () => undefined, add: async () => undefined }),
      keys: async () => [],
      delete: async () => true,
      match: async (url: string) => cache.get(url)?.clone(),
    },
    fetch: async () => { throw new Error("offline"); },
    URL,
    Response,
  };
  vm.runInNewContext(readFileSync(path.join(process.cwd(), "public", "rearvy-sw.js"), "utf8"), sandbox);
  async function navigate(url: string) {
    let responded: Promise<Response> | undefined;
    listeners.fetch({ request: { mode: "navigate", url }, respondWith: (promise: Promise<Response>) => { responded = promise; } });
    return (await responded)!.text();
  }
  return { navigate, listeners };
}

test("a failed navigation to the dock gets the sky bubble, never the offline page", async () => {
  const { navigate } = loadWorker(["/offline.html", "/dock-offline.html"]);
  assert.equal(await navigate("http://localhost:3000/dictation-overlay"), "cached:/dock-offline.html");
  assert.equal(await navigate("http://localhost:3000/dictation-overlay/"), "cached:/dock-offline.html");
});

test("every other failed navigation still gets the offline page", async () => {
  const { navigate } = loadWorker(["/offline.html", "/dock-offline.html"]);
  assert.equal(await navigate("http://localhost:3000/chat/new"), "cached:/offline.html");
  assert.equal(await navigate("http://localhost:3000/dictation-overlays-other"), "cached:/offline.html");
});

test("both offline pages are cached on install, and the cache name changed so old copies are cleared", () => {
  const source = readFileSync(path.join(process.cwd(), "public", "rearvy-sw.js"), "utf8");
  assert.ok(source.includes("cache.addAll([OFFLINE_URL, DOCK_OFFLINE_URL])"));
  assert.ok(source.includes('"rearvy-offline-v2"'));
});

test("the dock offline page is transparent, reloads when the network returns and exposes only the bubble", () => {
  const html = readFileSync(path.join(process.cwd(), "public", "dock-offline.html"), "utf8");
  assert.ok(html.includes("background: transparent"));
  assert.ok(html.includes('addEventListener("online"'));
  assert.ok(html.includes("setShapeRegion"));
  assert.ok(!html.includes("You are offline</h1>"), "it is not the full-page offline message");
});
