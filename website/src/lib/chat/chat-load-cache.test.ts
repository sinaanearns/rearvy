import test from "node:test";
import assert from "node:assert/strict";

test("cache expires, evicts least recently read, and isolates accounts and outstanding requests", async t => {
  const auth = require.resolve("@/lib/firebase/auth");
  const original = require.cache[auth];
  require.cache[auth] = { exports: { getIdToken: async () => "test" }, loaded: true } as NodeModule;
  t.after(() => {
    if (original) require.cache[auth] = original;
    else delete require.cache[auth];
  });
  // Load after the auth stub so no Firebase client or credentials are needed.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const cache: typeof import("./chat-load-cache") = require("./chat-load-cache");
  let now = 1;
  t.mock.method(Date, "now", () => now);
  let content = "test";
  t.mock.method(globalThis, "fetch", async (url: string) => Response.json({
    chat: { id: url.split("/").pop() }, messages: [{ id: "m", role: "user", content }],
  }));
  cache.bindChatCacheToUser("a");
  for (let i = 0; i < 30; i++) await cache.fetchChat(String(i));
  assert.ok(cache.peekChat("0"));
  await cache.fetchChat("30");
  assert.equal(cache.peekChat("1"), null);
  assert.ok(cache.peekChat("0"));
  now += 300000;
  assert.equal(cache.peekChat("0"), null);
  content = "x".repeat(1_100_000);
  await cache.fetchChat("large");
  assert.equal(cache.peekChat("large"), null);
  content = "test";
  const old = cache.fetchChat("shared");
  cache.bindChatCacheToUser("b");
  const next = cache.fetchChat("shared");
  assert.equal(next, cache.fetchChat("shared"));
  await assert.rejects(old, cache.ChatNotAvailableError);
  assert.equal(await next, cache.peekChat("shared"));
  cache.bindChatCacheToUser(null);
  assert.equal(cache.peekChat("shared"), null);
});
