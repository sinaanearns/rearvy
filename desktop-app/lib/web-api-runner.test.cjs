"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const {
  buildCliArgs,
  childEnv,
  homeFor,
  resolveCliPath,
  runWebApiJob,
  syncDown,
  syncUp,
} = require("./web-api-runner.cjs");

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "rearvy-webapi-test-"));
}

test("CLI arguments are one flag=value each, never --write or --allow-writes", () => {
  const teach = buildCliArgs("teach", {
    site: "hn-demo",
    op: "links",
    trigger: "https://news.ycombinator.com/from?site={domain}",
    example: { domain: "github.com" },
    example2: { domain: "--allow-writes" },
    match: { path: "/from" },
    html: { items: "tr.athing", fields: { title: ".titleline > a" } },
    pick: ["title", "url"],
  });
  assert.deepEqual(teach.slice(0, 3), ["add", "hn-demo", "links"]);
  assert.ok(teach.includes("--trigger=https://news.ycombinator.com/from?site={domain}"));
  assert.ok(teach.includes("--example=domain=github.com"));
  // A hostile value stays inside its own flag.
  assert.ok(teach.includes("--example2=domain=--allow-writes"));
  assert.ok(teach.includes("--match=path=/from"));
  assert.ok(teach.includes("--pick=title,url"));
  assert.equal(teach.includes("--write"), false);
  assert.equal(teach.includes("--allow-writes"), false);

  assert.deepEqual(buildCliArgs("call", { site: "goodreads", op: "searchBooks", args: { q: "piranesi" } }), [
    "call", "goodreads", "searchBooks", '--json={"q":"piranesi"}',
  ]);
  assert.deepEqual(buildCliArgs("login", { site: "linkedin" }), ["login", "linkedin", "--window"]);
  assert.deepEqual(buildCliArgs("scout", { url: "https://hn.algolia.com/?q=sqlite", examples: { q: "sqlite" } }), [
    "capture", "https://hn.algolia.com/?q=sqlite", "--outline", "--example=q=sqlite",
  ]);
});

test("bad job input is refused before anything runs", () => {
  assert.throws(() => buildCliArgs("call", { site: "--help", op: "x" }), /site/);
  assert.throws(() => buildCliArgs("call", { site: "x", op: "-rf" }), /operation/);
  assert.throws(() => buildCliArgs("scout", { url: "file:///etc/passwd" }), /https/);
  assert.throws(() => buildCliArgs("teach", { site: "x", op: "y", trigger: "https://a.com/{q}", example: { "bad name": "abc" } }));
  assert.throws(() => buildCliArgs("export", { site: "x" }), /Unknown/);
});

test("each Rearvy account gets its own state directory, and the child gets no server secrets", () => {
  const a = homeFor("/data", "owner-a");
  assert.notEqual(a, homeFor("/data", "owner-b"));
  assert.equal(path.dirname(a), path.join("/data", "api-anything"));
  assert.throws(() => homeFor("/data", ""), /Sign in/);

  const env = childEnv("/home/x", { PATH: "/bin", FIREBASE_PRIVATE_KEY: "secret", REARVY_LOG_LEVEL: "debug" });
  assert.equal(env.PATH, "/bin");
  assert.equal(env.FIREBASE_PRIVATE_KEY, undefined);
  assert.equal(env.ELECTRON_RUN_AS_NODE, "1");
  assert.equal(env.API_ANYTHING_HOME, "/home/x");
});

test("sync keeps the newer spec and session on each side", () => {
  const home = tempDir();
  try {
    const older = { name: "site1", operations: [{ name: "a", learnedAt: "2026-10-01T00:00:00Z" }] };
    const newer = { name: "site1", operations: [{ name: "a", learnedAt: "2026-10-05T00:00:00Z" }] };
    syncDown(home, { site: "site1", spec: older, sessionText: JSON.stringify({ cookies: [], values: {}, updatedAt: "2026-10-01T00:00:00Z" }) });
    assert.deepEqual(syncUp(home, "site1").spec, older);

    syncDown(home, { site: "site1", spec: newer, sessionText: null });
    assert.deepEqual(syncUp(home, "site1").spec, newer, "a newer cloud spec replaces the local one");

    syncDown(home, { site: "site1", spec: older, sessionText: JSON.stringify({ cookies: [], values: {}, updatedAt: "2026-09-01T00:00:00Z" }) });
    const up = syncUp(home, "site1");
    assert.deepEqual(up.spec, newer, "an older cloud spec does not replace a newer local one");
    assert.match(up.sessionText, /2026-10-01/, "an older cloud session does not replace a newer local one");

    syncDown(home, { site: "../escape", spec: newer, sessionText: "{}" });
    assert.equal(fs.existsSync(path.join(home, "escape.json")), false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("a call job runs the real CLI against a learned spec and returns what to sync", async () => {
  const server = http.createServer((request, response) => {
    const q = new URL(request.url, "http://x").searchParams.get("q");
    response.writeHead(200, { "content-type": "application/json", "set-cookie": "sid=desktop-session-value-1; Path=/" });
    response.end(JSON.stringify({ items: [{ title: `Hit ${q}` }] }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const userData = tempDir();
  const spec = {
    name: "fixture",
    baseUrl: origin,
    operations: [{
      name: "search",
      request: { method: "GET", url: `${origin}/api/search?q=kittens`, headers: { accept: "application/json" } },
      slots: [{ param: "q", at: ["query:q"] }],
      volatile: [],
      trigger: { url: `${origin}/search?q={q}` },
      match: { path: "/api/search" },
      response: { format: "json", contentType: "application/json", extract: "items" },
      params: [{ name: "q", type: "string", required: true, example: "kittens" }],
      readOnly: true,
      minTier: 1,
      learnedLoggedIn: false,
      learnedAt: "2026-10-09T00:00:00.000Z",
    }],
  };
  try {
    const outcome = await runWebApiJob(
      { userId: "owner-a", job: { id: "j", kind: "call", input: { site: "fixture", op: "search", args: { q: "otters" } }, sync: { site: "fixture", spec, sessionText: null } } },
      // Node stands in for Electron in Node mode.
      { userDataDir: userData, execPath: process.execPath, cliPath: resolveCliPath() }
    );
    assert.equal(outcome.ok, true, outcome.error);
    assert.equal(outcome.result.ok, true, JSON.stringify(outcome.result));
    assert.deepEqual(outcome.result.data, [{ title: "Hit otters" }]);
    assert.equal(outcome.sync.site, "fixture");
    assert.equal(outcome.sync.spec.name, "fixture");
    assert.match(outcome.sync.sessionText, /desktop-session-value-1/);
  } finally {
    server.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test("a job for a site the owner removed signs out and deletes the local copy first", async () => {
  const userData = tempDir();
  const home = homeFor(userData, "owner-a");
  fs.mkdirSync(path.join(home, "sites"), { recursive: true });
  fs.mkdirSync(path.join(home, "sessions"), { recursive: true });
  fs.writeFileSync(path.join(home, "sites", "fixture.json"), JSON.stringify({ name: "fixture", operations: [] }));
  fs.writeFileSync(path.join(home, "sessions", "fixture.json"), JSON.stringify({ cookies: [{ name: "sid", value: "old" }], values: {} }));
  const runs = [];
  const fakeSpawn = (_exec, args) => {
    runs.push(args.slice(1));
    const { EventEmitter } = require("node:events");
    const { PassThrough } = require("node:stream");
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => {};
    setImmediate(() => {
      child.stdout.end(args[1] === "verify" ? '{"ok":true,"verified":0}\n' : '{"ok":true}\n');
      child.emit("close", 0);
    });
    return child;
  };
  try {
    const outcome = await runWebApiJob(
      { userId: "owner-a", job: { kind: "verify", input: { site: "fixture" }, sync: { site: "fixture", spec: null, sessionText: null, forget: true } } },
      { userDataDir: userData, execPath: "node", cliPath: "cli.js", spawnImpl: fakeSpawn }
    );
    assert.equal(outcome.ok, true);
    assert.deepEqual(runs, [["logout", "fixture"], ["verify", "fixture"]]);
    assert.equal(fs.existsSync(path.join(home, "sessions", "fixture.json")), false);
    assert.equal(fs.existsSync(path.join(home, "sites", "fixture.json")), false);
    assert.equal(outcome.sync.sessionText, null, "nothing old is uploaded again");
  } finally {
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test("a job the runner cannot start reports an error instead of throwing", async () => {
  const outcome = await runWebApiJob({ userId: "owner-a", job: { kind: "call", input: { site: "x", op: "y" } } }, {
    userDataDir: tempDir(),
    execPath: path.join(os.tmpdir(), "no-such-node-binary"),
    cliPath: "cli.js",
  });
  assert.equal(outcome.ok, false);
  assert.match(outcome.error, /could not start/);
});
