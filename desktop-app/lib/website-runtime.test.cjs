const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { getTracedStandaloneNodeModules } = require("./website-runtime.cjs");

test("packaged root server resolves dependencies traced under website", (t) => {
  const tempRoot = fs.realpathSync(os.tmpdir());
  const websiteRoot = fs.mkdtempSync(path.join(tempRoot, "rearvy-standalone-"));
  t.after(() => {
    const resolved = fs.realpathSync(websiteRoot);
    if (path.dirname(resolved) !== tempRoot || !path.basename(resolved).startsWith("rearvy-standalone-")) {
      throw new Error("Refusing to remove an unexpected test directory.");
    }
    fs.rmSync(resolved, { recursive: true, force: true });
  });

  const standaloneRoot = path.join(websiteRoot, ".next", "standalone");
  const rootServer = path.join(standaloneRoot, "server.js");
  const nestedServer = path.join(standaloneRoot, "website", "server.js");
  const tracedModules = path.join(standaloneRoot, "website", "node_modules");
  fs.mkdirSync(path.join(tracedModules, "next"), { recursive: true });

  assert.equal(getTracedStandaloneNodeModules(websiteRoot, rootServer), tracedModules);
  assert.equal(getTracedStandaloneNodeModules(websiteRoot, nestedServer), null);

  fs.mkdirSync(path.join(standaloneRoot, "node_modules", "next"), { recursive: true });
  assert.equal(getTracedStandaloneNodeModules(websiteRoot, rootServer), null);
});
