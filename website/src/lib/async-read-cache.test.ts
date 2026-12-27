import assert from "node:assert/strict";
import test from "node:test";
import { AsyncReadCache } from "./async-read-cache";

test("duplicate concurrent and subsequent reads share one query until TTL", async () => {
  let now = 0;
  let reads = 0;
  const cache = new AsyncReadCache<number>(60_000, 5, () => now);
  const query = async () => ++reads;
  assert.deepEqual(await Promise.all([cache.get("owner", query), cache.get("owner", query)]), [1, 1]);
  now = 59_999;
  assert.equal(await cache.get("owner", query), 1);
  now = 60_000;
  assert.equal(await cache.get("owner", query), 2);
});

test("slow in-flight queries remain coalesced and TTL begins on completion", async () => {
  let now = 0;
  let resolve!: (value: number) => void;
  const cache = new AsyncReadCache<number>(10, 5, () => now);
  const pending = cache.get("owner", () => new Promise<number>((done) => { resolve = done; }));
  await Promise.resolve();
  now = 100;
  const duplicate = cache.get("owner", async () => 2);
  resolve(1);
  assert.deepEqual(await Promise.all([pending, duplicate]), [1, 1]);
  now = 109;
  assert.equal(await cache.get("owner", async () => 3), 1);
});

test("tenants and query filters never share cached data", async () => {
  const cache = new AsyncReadCache<string>(60_000);
  assert.equal(await cache.get('"owner-a":[10,false]', async () => "a"), "a");
  assert.equal(await cache.get('"owner-b":[10,false]', async () => "b"), "b");
  assert.equal(await cache.get('"owner-a":[10,true]', async () => "unread"), "unread");
  cache.invalidatePrefix('"owner-a":');
  assert.equal(await cache.get('"owner-a":[10,false]', async () => "new-a"), "new-a");
  assert.equal(await cache.get('"owner-b":[10,false]', async () => "wrong"), "b");
});

test("write invalidation prevents an older pending query from repopulating the cache", async () => {
  const cache = new AsyncReadCache<number>(60_000);
  let resolve!: (value: number) => void;
  const old = cache.get("owner", () => new Promise<number>((done) => { resolve = done; }));
  await Promise.resolve();
  cache.invalidate("owner");
  assert.equal(await cache.get("owner", async () => 2), 2);
  resolve(1);
  await old;
  assert.equal(await cache.get("owner", async () => 3), 2);
});

test("query failures are not cached and late failures cannot evict a newer read", async () => {
  const cache = new AsyncReadCache<number>(60_000);
  let reject!: (error: Error) => void;
  const old = cache.get("owner", () => new Promise<number>((_, fail) => { reject = fail; }));
  await Promise.resolve();
  cache.invalidate("owner");
  assert.equal(await cache.get("owner", async () => 2), 2);
  reject(new Error("offline"));
  await assert.rejects(old, /offline/);
  assert.equal(await cache.get("owner", async () => 3), 2);
  await assert.rejects(cache.get("error", async () => { throw new Error("quota"); }), /quota/);
  assert.equal(await cache.get("error", async () => 4), 4);
});

test("cache capacity is bounded", async () => {
  const cache = new AsyncReadCache<number>(60_000, 2);
  for (const [key, value] of [["a", 1], ["b", 2], ["c", 3]] as const) {
    await cache.get(key, async () => value);
  }
  assert.equal(await cache.get("a", async () => 4), 4);
});
