/* Start the optional local model service before Rearvy's root dev commands. */
const { spawn } = require('node:child_process');
const { openSync, closeSync, mkdirSync, existsSync } = require('node:fs');
const path = require('node:path');
const os = require('node:os');

function localServerEnvironment(env) {
  const url = new URL(env.LOCAL_AI_BASE_URL || 'http://127.0.0.1:11434/v1');
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.username || url.password || url.search || url.hash) {
    throw new Error('LOCAL_AI_BASE_URL must be an HTTP loopback endpoint without credentials.');
  }
  return {
    origin: url.origin,
    env: {
      ...env,
      OLLAMA_HOST: url.host,
      OLLAMA_NO_CLOUD: '1',
      OLLAMA_CONTEXT_LENGTH: '16384',
      OLLAMA_NUM_PARALLEL: '1',
      OLLAMA_KEEP_ALIVE: '15m',
      ...(env.LOCAL_AI_DISABLE_CUDA_GRAPHS === '1' ? { GGML_CUDA_DISABLE_GRAPHS: '1' } : {}),
    },
  };
}

async function ensureLocalAI(env = process.env) {
  if (env.LOCAL_AI_ENABLED !== '1' && env.REARVY_MOTION_LOCAL_AI !== '1') return;
  const config = localServerEnvironment(env);
  const ready = async () => {
    try {
      const response = await fetch(`${config.origin}/api/version`, { signal: AbortSignal.timeout(1500) });
      return response.ok && typeof (await response.json()).version === 'string';
    } catch { return false; }
  };
  if (await ready()) {
    console.log('[local-ai] Ollama is already running');
    return;
  }

  const root = path.join(env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Rearvy', 'ollama');
  const executable = env.LOCAL_AI_EXECUTABLE || (process.platform === 'win32' ? path.join(root, 'ollama.exe') : 'ollama');
  if (process.platform === 'win32' && !existsSync(executable)) {
    throw new Error('Local AI is enabled but Ollama is not installed. See docs/local-ai.md.');
  }
  mkdirSync(root, { recursive: true });
  const output = openSync(path.join(root, 'server.log'), 'a');
  let launchError;
  try {
    const child = spawn(executable, ['serve'], { env: config.env, detached: true, windowsHide: true, stdio: ['ignore', output, output] });
    child.on('error', error => { launchError = error; });
    child.unref();
  } finally { closeSync(output); }

  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (launchError) throw launchError;
    if (await ready()) {
      console.log('[local-ai] Ollama started on loopback with cloud features disabled');
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error(`Local AI did not start. Check ${path.join(root, 'server.log')}.`);
}

module.exports = { ensureLocalAI, localServerEnvironment };

if (require.main === module) {
  const websiteRoot = path.resolve(__dirname, '../../website');
  const { loadEnvConfig } = require(require.resolve('@next/env', { paths: [websiteRoot] }));
  loadEnvConfig(websiteRoot, true);
  ensureLocalAI().catch(error => {
    console.error('[local-ai]', error.message);
    process.exitCode = 1;
  });
}
