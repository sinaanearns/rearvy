const { readFileSync } = require("node:fs");
const { parseEnv } = require("node:util");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
// Windows Task Scheduler may terminate the supervising shell before its child.
// Never leave an orphan competing for the same relay connection.
if (process.platform === "win32") {
  const supervisor = process.ppid;
  setInterval(() => {
    try { process.kill(supervisor, 0); }
    catch (error) { if (error.code === "ESRCH") process.exit(0); }
  }, 3000).unref();
}
const settings = parseEnv(readFileSync(path.join(root, ".env.local"), "utf8"));
// No model provider, billing, scheduler or signing keys in the host process.
for (const name of Object.keys(process.env)) {
  if (!/^(REARVY_STAFFING_TOKEN|PATH|SYSTEMROOT|TEMP|TMP|USERPROFILE|LOCALAPPDATA|APPDATA|WINDIR|SYSTEMDRIVE)$/i.test(name))
    delete process.env[name];
}
for (const name of [
  "FIREBASE_SERVICE_ACCOUNT", "FIREBASE_STORAGE_BUCKET", "NEXT_PUBLIC_FIREBASE_PROJECT_ID",
  "INTEGRATION_ENCRYPTION_KEY", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET",
  "MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_SECRET", "MICROSOFT_TENANT_ID",
]) {
  if (settings[name]) process.env[name] = settings[name];
}
process.env.NODE_ENV = "production";
process.env.LOCAL_AI_ONLY = "1";
process.env.LOCAL_AI_ENABLED = "1";
process.env.LOCAL_AI_BASE_URL = "http://127.0.0.1:11436/v1";
process.env.LOCAL_AI_MODEL = "qwen3.5:4b";
process.env.REARVY_STAFFING_HOST = "1";
process.env.NEXT_PUBLIC_APP_URL = "https://www.rearvy.com";
const { ensureLocalAI } = require("../../scripts/local-ai/start.cjs");
const runtime = { LOCAL_AI_ENABLED: "1", LOCAL_AI_DISABLE_CUDA_GRAPHS: "1",
  LOCAL_AI_BASE_URL: process.env.LOCAL_AI_BASE_URL };
for (const key of ["PATH", "SystemRoot", "TEMP", "TMP", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "WINDIR"]) {
  if (process.env[key]) runtime[key] = process.env[key];
}
// Keep credentials out of the model server. Deterministic commands, spreadsheet
// adapters and polling remain usable even if local inference is unavailable.
void ensureLocalAI(runtime).catch(() => console.log(new Date().toISOString(), "local model unavailable"));
require("./generated/staffing-host.cjs");
