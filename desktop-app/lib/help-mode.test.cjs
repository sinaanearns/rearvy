"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  AWAY_MS,
  BASE_COOLDOWN_MS,
  BUSY_INPUTS,
  MAX_APPS,
  STALL_MS,
  createHelpStore,
  createHelpWatcher,
  normalizeApp,
  sameApp,
} = require("./help-mode.cjs");

function memoryFs() {
  const files = new Map();
  return {
    files,
    async readFile(file) {
      if (!files.has(file)) throw Object.assign(new Error("missing"), { code: "ENOENT" });
      return files.get(file);
    },
    async writeFile(file, data) { files.set(file, data); },
    async rename(from, to) { files.set(to, files.get(from)); files.delete(from); },
    async unlink(file) { files.delete(file); },
    async mkdir() {},
  };
}

function setup({ apps = ["Blender"], blocked = false } = {}) {
  let clock = 1_000_000;
  const nudges = [];
  const store = {
    watches: (app) => apps.some((entry) => sameApp(entry, app)),
  };
  const watcher = createHelpWatcher({
    store,
    now: () => clock,
    isBlocked: () => blocked,
    onNudge: (info) => nudges.push(info),
  });
  return {
    watcher,
    nudges,
    advance(ms) { clock += ms; },
    /** A burst of steady activity ending now. */
    work(count = BUSY_INPUTS + 5) { for (let i = 0; i < count; i += 1) { watcher.onInput(); clock += 800; } },
  };
}

test("app names match across process names, spacing and case", () => {
  assert.equal(normalizeApp("Blender.exe"), "blender");
  assert.equal(sameApp("FL Studio", "FL64"), false);
  assert.equal(sameApp("FL Studio", "flstudio"), true);
  assert.equal(sameApp("Blender", "blender.exe"), true);
  assert.equal(sameApp("", "blender"), false);
  assert.equal(sameApp("Word", "Wordpad"), false, "short names never match by containment");
  assert.equal(sameApp("Premiere", "Adobe Premiere Pro"), true, "a longer spoken name may be part of the process name");
});

test("busy, then silent for a while in a watched app, offers help once", () => {
  const { watcher, nudges, work, advance } = setup();
  watcher.onForeground({ app: "blender", title: "secret project" });
  work();
  advance(STALL_MS - 5_000);
  assert.equal(watcher.tick(), null, "not stalled long enough yet");
  advance(6_000);
  assert.equal(watcher.tick(), "blender");
  assert.deepEqual(nudges, [{ app: "blender" }]);
  assert.equal(watcher.tick(), null, "one offer per stall");
});

test("an app the user did not choose is never watched", () => {
  const { watcher, nudges, work, advance } = setup({ apps: ["Blender"] });
  watcher.onForeground({ app: "chrome" });
  work();
  advance(STALL_MS + 1_000);
  assert.equal(watcher.tick(), null);
  assert.deepEqual(nudges, []);
});

test("thin activity, or walking away, does not count as being stuck", () => {
  const thin = setup();
  thin.watcher.onForeground({ app: "blender" });
  thin.work(5);
  thin.advance(STALL_MS + 1_000);
  assert.equal(thin.watcher.tick(), null);

  const away = setup();
  away.watcher.onForeground({ app: "blender" });
  away.work();
  away.advance(AWAY_MS + 1_000);
  assert.equal(away.watcher.tick(), null);
});

test("switching apps resets the stall, and nothing is offered while Maria is busy", () => {
  const switched = setup({ apps: ["Blender", "Figma"] });
  switched.watcher.onForeground({ app: "blender" });
  switched.work();
  switched.watcher.onForeground({ app: "figma" });
  switched.advance(STALL_MS + 1_000);
  assert.equal(switched.watcher.tick(), null);

  const busy = setup({ blocked: true });
  busy.watcher.onForeground({ app: "blender" });
  busy.work();
  busy.advance(STALL_MS + 1_000);
  assert.equal(busy.watcher.tick(), null);
});

test("declining makes the next offer in that app wait twice as long", () => {
  const { watcher, nudges, work, advance } = setup();
  watcher.onForeground({ app: "blender" });
  work();
  advance(STALL_MS + 1_000);
  watcher.tick();
  watcher.declined("blender");

  advance(BASE_COOLDOWN_MS);
  work();
  advance(STALL_MS + 1_000);
  assert.equal(watcher.tick(), null, "still cooling down after one decline");
  advance(BASE_COOLDOWN_MS);
  work();
  advance(STALL_MS + 1_000);
  assert.equal(watcher.tick(), "blender");
  assert.equal(nudges.length, 2);
});

test("the store keeps a short list on disk, toggles the mode and never turns it on if saving fails", async () => {
  const fileSystem = memoryFs();
  const store = createHelpStore({ filePath: "/data/help.json", fileSystem });
  await store.ready;
  assert.deepEqual(store.get(), { enabled: false, apps: [] });
  assert.equal(store.watches("blender"), false);

  await store.watch("Blender");
  assert.equal(store.watches("blender.exe"), true);
  await store.watch("blender");
  assert.deepEqual(store.get().apps, ["Blender"], "no duplicates");

  const reloaded = createHelpStore({ filePath: "/data/help.json", fileSystem });
  await reloaded.ready;
  assert.deepEqual(reloaded.get(), { enabled: true, apps: ["Blender"] });

  await store.unwatch("Blender");
  assert.deepEqual(store.get(), { enabled: false, apps: [] });
  await store.watch("Figma");
  await store.disableAll();
  assert.equal(store.watches("figma"), false);

  const failing = createHelpStore({ filePath: "/data/x.json", fileSystem: { ...memoryFs(), writeFile: async () => { throw new Error("disk full"); } } });
  await failing.ready;
  await assert.rejects(failing.watch("Blender"));
  assert.equal(failing.watches("blender"), false);
});

test("the list is capped", async () => {
  const store = createHelpStore({ filePath: "/data/cap.json", fileSystem: memoryFs() });
  for (let i = 0; i < MAX_APPS + 4; i += 1) await store.watch(`App${String.fromCharCode(65 + i)}${i}`);
  assert.equal(store.get().apps.length, MAX_APPS);
});
