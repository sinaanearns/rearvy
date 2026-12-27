import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const runtime = path.join(root, "desktop-app/.generated/agent-s-runtime");
const downloads = path.join(root, "desktop-app/.generated/agent-s-downloads");
const lock = JSON.parse(fs.readFileSync(path.join(root, "scripts/agent-s/runtime-downloads.json"), "utf8"));
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit", shell: false, windowsHide: true });
  if (result.error || result.status !== 0) throw new Error(`${path.basename(command)} failed: ${result.error?.message || result.status}`);
}
async function download(name, spec) {
  const target = path.join(downloads, name);
  if (!fs.existsSync(target) || hash(target) !== spec.sha256) {
    const response = await fetch(spec.url, { signal: AbortSignal.timeout(180_000) });
    if (!response.ok) throw new Error(`Runtime download failed: HTTP ${response.status}`);
    fs.writeFileSync(target, Buffer.from(await response.arrayBuffer()));
  }
  if (hash(target) !== spec.sha256) throw new Error(`Checksum mismatch: ${name}`);
  return target;
}
if (process.platform !== "win32" || process.arch !== "x64") throw new Error("Prepare Agent S on Windows x64.");
fs.mkdirSync(runtime, { recursive: true }); fs.mkdirSync(downloads, { recursive: true });
const python = path.join(runtime, "python/python.exe");
if (!fs.existsSync(python)) {
  const archive = await download("python.tar.gz", lock.python);
  run("tar.exe", ["-xzf", archive, "-C", runtime]);
}
const tesseract = path.join(runtime, "tesseract/tesseract.exe");
if (!fs.existsSync(tesseract)) {
  const installer = await download("tesseract.exe", lock.tesseract);
  const extractor = path.join(root, "desktop-app/node_modules/electron-winstaller/vendor/7z.exe");
  if (!fs.existsSync(extractor)) throw new Error("Install desktop build dependencies to obtain 7-Zip.");
  // Extract the signed installer as data. Never execute its installer/uninstaller.
  run(extractor, ["x", installer, `-o${path.dirname(tesseract)}`, "-y"]);
}
run(process.env.UV || "uv", ["pip", "sync", "scripts/agent-s/requirements-win.lock", "--python", python, "--require-hashes", "--break-system-packages"]);
const english = await download("eng.traineddata", lock.english);
fs.copyFileSync(english, path.join(runtime, "tesseract/tessdata/eng.traineddata"));
run(python, ["-s", "scripts/agent-s/verify.py", "--runtime", runtime]);
run(python, ["-B", "scripts/agent-s/pack-source.py"]);
const files = {};
function inventory(folder) {
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    if (entry.name === "__pycache__" || entry.name.endsWith(".pyc") || entry.name.startsWith("uninstall") || entry.name === "$PLUGINSDIR") continue;
    const full = path.join(folder, entry.name);
    if (entry.isSymbolicLink()) throw new Error("Runtime must not depend on external symlinks.");
    if (entry.isDirectory()) inventory(full);
    else if (entry.name !== "runtime-manifest.json") files[path.relative(runtime, full).replaceAll("\\", "/")] = hash(full);
  }
}
inventory(runtime);
const versions = spawnSync(python, ["-B", "-c", "import importlib.metadata as m,json;print(json.dumps({d.metadata['Name']: d.version for d in m.distributions()}))"], { encoding: "utf8", windowsHide: true });
if (versions.status !== 0) throw new Error("Dependency inventory failed.");
fs.writeFileSync(path.join(runtime, "runtime-manifest.json"), JSON.stringify({
  python: "3.11.15", downloads: lock, packages: JSON.parse(versions.stdout), requirementsSha256: hash(path.join(root, "scripts/agent-s/requirements-win.lock")), files,
}, null, 2) + "\n");
console.log("Agent S Windows runtime prepared and verified.");
