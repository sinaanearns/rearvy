import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { isRedisConfigured, getRedisClient, redisSet, redisGet, redisDelete } from './redis.ts';

test('Upstash Redis integration test', async (t) => {
  if (!isRedisConfigured()) {
    t.skip('Redis credentials are not configured in test environment');
    return;
  }

  const client = getRedisClient();
  assert.ok(client, 'Redis client should be initialized');

  const pingResult = await client.ping();
  assert.strictEqual(pingResult, 'PONG', 'Ping to Upstash Redis should return PONG');

  const testKey = `test:rearvy:healthcheck:${randomUUID()}`;
  const testData = { message: 'Redis is working with Rearvy!', timestamp: Date.now() };

  // Test SET
  const setOk = await redisSet(testKey, testData, 60);
  assert.strictEqual(setOk, true, 'Setting key should succeed');

  // Test GET
  const retrieved = await redisGet<typeof testData>(testKey);
  assert.deepStrictEqual(retrieved, testData, 'Retrieved value should match stored value');

  // Test DELETE
  const deleteOk = await redisDelete(testKey);
  assert.strictEqual(deleteOk, true, 'Deleting key should succeed');
  assert.strictEqual(await client.exists(testKey), 0, 'The disposable key must be gone');
});
