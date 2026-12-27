import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const result = spawnSync(path.join(root, "desktop-app/.generated/agent-s-runtime/python/python.exe"), ["-B", "-s", "scripts/agent-s/test_adapter.py"], { cwd: root, stdio: "inherit", windowsHide: true });
if (result.error) console.error("Prepare the Agent S runtime first: npm run agent-s:prepare");
process.exitCode = result.status ?? 1;
