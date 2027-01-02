const assert = require('node:assert/strict');
const test = require('node:test');
const { ensureLocalAI, localServerEnvironment } = require('./start.cjs');

test('disabled local AI does not contact or start a service', async () => {
  const originalFetch = global.fetch;
  global.fetch = () => { throw new Error('Unexpected network request'); };
  try { await ensureLocalAI({}); } finally { global.fetch = originalFetch; }
});

test('local service is private and concurrency is bounded for laptop GPU memory', () => {
  const result = localServerEnvironment({ LOCAL_AI_BASE_URL: 'http://127.0.0.1:11434/v1', OLLAMA_NO_CLOUD: '0' });
  assert.equal(result.origin, 'http://127.0.0.1:11434');
  assert.equal(result.env.OLLAMA_NO_CLOUD, '1');
  assert.equal(result.env.OLLAMA_NUM_PARALLEL, '1');
  assert.equal(result.env.GGML_CUDA_DISABLE_GRAPHS, undefined);
  assert.equal(localServerEnvironment({ LOCAL_AI_DISABLE_CUDA_GRAPHS: '1' }).env.GGML_CUDA_DISABLE_GRAPHS, '1');
  for (const url of ['https://remote.example/v1', 'http://user:pass@localhost:11434/v1']) {
    assert.throws(() => localServerEnvironment({ LOCAL_AI_BASE_URL: url }), /loopback/);
  }
});

test('motion can reuse Ollama independently of the general chat setting', async (t) => {
  const probe = t.mock.method(global, 'fetch', async () => Response.json({ version: '0.35.0' }));
  await ensureLocalAI({ REARVY_MOTION_LOCAL_AI: '1' });
  assert.ok(probe.mock.callCount() > 0);
});

test('an existing Ollama service is reused', async () => {
  const originalFetch = global.fetch;
  global.fetch = async () => Response.json({ version: '0.35.0' });
  try { await ensureLocalAI({ LOCAL_AI_ENABLED: '1' }); } finally { global.fetch = originalFetch; }
});
