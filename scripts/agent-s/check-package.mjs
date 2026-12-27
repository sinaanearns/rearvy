import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { ComputerUseProcess, runtimePaths } = require("../../desktop-app/lib/computer-use-process.cjs");
const resources = path.resolve(process.argv[2] || "");
if (!process.argv[2] || !fs.existsSync(path.join(resources, "app.asar"))) throw new Error("Pass the packaged Windows resources directory.");
const envPath = path.resolve("website/.env.local");
const secrets = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8").split(/\r?\n/)
  .map(line => /^(?:NVIDIA(?:_VISION)?_API_KEY|OPENROUTER_API_KEY)=(.*)$/.exec(line))
  .filter(Boolean).map(match => match[1].replace(/^['"]|['"]$/g, "")).filter(value => value.length > 12) : [];
let filesChecked = 0;
function scan(folder) {
  for (const file of fs.readdirSync(folder, { withFileTypes: true })) {
    const full = path.join(folder, file.name);
    if (file.isDirectory()) {
      if (!["node_modules", "agent-s-runtime", "agent-desktop"].includes(file.name)) scan(full);
    } else {
      if (/^\.env(?:\.|$)/.test(file.name)) throw new Error("Environment file found in packaged resources.");
      if (!/\.(?:js|cjs|json|asar)$/.test(file.name)) continue;
      const data = fs.readFileSync(full); filesChecked++;
      if (secrets.some(secret => data.includes(secret))) throw new Error("Provider credential found in packaged resources.");
    }
  }
}
scan(resources);
console.log(`Checked ${filesChecked} application files: no local provider keys or environment files found.`);
const paths = runtimePaths({ packaged: true, resourcesPath: resources });
const host = new ComputerUseProcess(paths);
try {
  host.launch();
  const result = await host.request("init", { ...paths, baseUrl: "http://127.0.0.1:1/v1", token: "synthetic", lease: "synthetic", width: 1280, height: 720 });
  console.log(JSON.stringify(result));
  console.log("Packaged runtime initialized without system Python or live inference.");
} finally { host.close(); }
