import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

test("release dry run leaves local download metadata unchanged", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "rearvy-release-dry-run-"));
  try {
    const downloads = path.join(root, "website", "public", "downloads");
    mkdirSync(downloads, { recursive: true });
    writeFileSync(path.join(root, "package.json"), JSON.stringify({ version: "1.2.3" }));
    const metadataPath = path.join(downloads, "latest-mac.json");
    const original = JSON.stringify({ version: "1.2.3", file: "Rearvy-mac-universal.dmg", url: "https://example.com/original" });
    writeFileSync(metadataPath, original);
    writeFileSync(path.join(downloads, "Rearvy-mac-universal.dmg"), "test installer");
    const preload = path.join(root, "mock-fetch.cjs");
    writeFileSync(preload, 'global.fetch = async url => url.includes("/releases?") ? Response.json([]) : new Response(null, { status: 404 });\n');
    const script = fileURLToPath(new URL("./create-github-release.mjs", import.meta.url));
    const result = spawnSync(process.execPath, ["--require", preload, script, "--mac", "--dry-run"], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, GITHUB_TOKEN: "test-token", REARVY_RELEASE_GITHUB_OWNER: "test-owner", REARVY_RELEASE_GITHUB_REPO: "test-releases" },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /DRY RUN/);
    assert.equal(readFileSync(metadataPath, "utf8"), original);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

for (const mode of ["success", "upload-failure", "resume"]) {
  test(`release publication: ${mode}`, () => {
    const uploadFails = mode === "upload-failure";
    const root = mkdtempSync(path.join(os.tmpdir(), "rearvy-release-publication-"));
    try {
      const downloads = path.join(root, "website", "public", "downloads");
      mkdirSync(downloads, { recursive: true });
      writeFileSync(path.join(root, "package.json"), JSON.stringify({ version: "1.2.3" }));
      writeFileSync(path.join(downloads, "latest-mac.json"), JSON.stringify({ version: "1.2.3", file: "Rearvy-mac-universal.dmg" }));
      writeFileSync(path.join(downloads, "Rearvy-mac-universal.dmg"), "test installer");
      const log = path.join(root, "events.jsonl");
      const preload = path.join(root, "mock-release.cjs");
      writeFileSync(preload, `
        const fs = require('node:fs');
        const log = event => fs.appendFileSync(process.env.RELEASE_TEST_LOG, JSON.stringify(event) + '\\n');
        require('node:child_process').execFileSync = () => {
          log({type: 'upload'});
          if (process.env.RELEASE_TEST_FAIL === 'true') throw new Error('simulated upload failure');
        };
        require('node:module').syncBuiltinESMExports();
        global.fetch = async (url, options = {}) => {
          const method = options.method || 'GET';
          const body = options.body ? JSON.parse(options.body) : undefined;
          log({type: 'request', method, url, body});
          if (url.endsWith('/releases/latest') || url.includes('/releases/tags/')) return new Response(null, {status: 404});
          if (url.includes('/releases?')) return Response.json(process.env.RELEASE_TEST_RESUME === 'true' ? [{id: 42, draft: true, tag_name: 'v1.2.3', upload_url: 'https://example.com/upload{?name,label}', assets: []}] : []);
          if (method === 'POST' && url.endsWith('/releases')) return Response.json({id: 42, draft: body.draft, upload_url: 'https://example.com/upload{?name,label}', assets: []});
          if (url.endsWith('/commits?per_page=1')) return Response.json([{sha: 'example'}]);
          return Response.json({default_branch: 'main'});
        };
      `);
      const script = fileURLToPath(new URL("./create-github-release.mjs", import.meta.url));
      const result = spawnSync(process.execPath, ["--require", preload, script, "--mac"], {
        cwd: root,
        encoding: "utf8",
        env: { ...process.env, GITHUB_TOKEN: "test-token", REARVY_RELEASE_GITHUB_OWNER: "test-owner", REARVY_RELEASE_GITHUB_REPO: "test-releases", RELEASE_TEST_LOG: log, RELEASE_TEST_FAIL: String(uploadFails), RELEASE_TEST_RESUME: String(mode === "resume") },
      });
      assert.equal(result.status, uploadFails ? 1 : 0, result.stderr);
      const events = readFileSync(log, "utf8").trim().split("\n").map(JSON.parse);
      const create = events.find(event => event.method === "POST" && event.url.endsWith("/releases"));
      if (mode === "resume") assert.equal(create, undefined);
      else assert.equal(create?.body.draft, true);
      const uploadIndexes = events.flatMap((event, index) => event.type === "upload" ? [index] : []);
      const publishIndex = events.findIndex(event => event.method === "PATCH" && event.body?.draft === false);
      assert.ok(uploadIndexes.length > 0);
      if (uploadFails) assert.equal(publishIndex, -1);
      else assert.ok(publishIndex > Math.max(...uploadIndexes));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
}

test("packaged Windows updates and release uploads use the public repository", () => {
  const read = name => readFileSync(new URL(name, import.meta.url), "utf8");
  const [provider] = JSON.parse(read("../desktop-app/package.json")).build.publish;
  assert.deepEqual(provider, { provider: "github", owner: "sinaanearns", repo: "rearvy" });
  const config = read("../desktop-app/app-update.yml");
  for (const [key, value] of Object.entries(provider)) {
    assert.match(config, new RegExp("^" + key + ": " + value + "$", "m"));
  }
  assert.match(read("./create-github-release.mjs"), /const DEFAULT_REPO = "rearvy";/);
});
