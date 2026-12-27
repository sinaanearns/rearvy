"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

const { MAX_EVENTS_PER_MINUTE, MAX_FOLDERS, cleanFolders, createWorkFileWatcher, isIgnoredPath } = require("./work-files.cjs");

const enabled = { enabled: true, noticeVersion: 1, excludedApps: [] };
const consenting = { acknowledgedNoticeVersion: 1 };
const exists = () => true;

function setup() {
  let time = new Date("2026-10-13T09:00:00Z").getTime();
  const appended = [];
  const store = { append: (event) => appended.push(event) };
  const watchers = new Map();
  const closed = [];
  const watch = (folder, _options, listener) => {
    const watcher = { close: () => closed.push(folder), on: () => {} };
    watchers.set(folder, { listener, watcher });
    return watcher;
  };
  const watcher = createWorkFileWatcher({ store, watch, now: () => new Date(time) });
  return {
    watcher,
    appended,
    closed,
    watchers,
    advance: (ms) => {
      time += ms;
    },
    touch: (folder, fileName) => watchers.get(folder)?.listener("change", fileName),
  };
}

const home = path.resolve("/home/dana");
const docs = path.join(home, "Documents");
const folderOf = (...parts) => path.join(docs, ...parts);

test("system, tooling and secret folders and temporary files are never watched or recorded", () => {
  assert.equal(isIgnoredPath("C:\\Users\\dana\\AppData\\Local\\x.db"), true);
  assert.equal(isIgnoredPath("/home/dana/project/node_modules/lib/index.js"), true);
  assert.equal(isIgnoredPath("/home/dana/.ssh/id_rsa"), true);
  assert.equal(isIgnoredPath("/home/dana/Documents/~$report.docx"), true);
  assert.equal(isIgnoredPath("/home/dana/Documents/draft.tmp"), true);
  assert.equal(isIgnoredPath("/home/dana/Documents/.hidden"), true);
  assert.equal(isIgnoredPath("/home/dana/Documents/report.docx"), false);
});

test("a chosen folder must exist, cannot be a whole drive or a system folder, and the list is capped", () => {
  const root = path.parse(docs).root;
  assert.deepEqual(cleanFolders([docs, docs, root, "x".repeat(300), 5, "", null], { exists }), [docs]);
  assert.deepEqual(cleanFolders([path.join(home, "AppData"), path.join(home, ".ssh")], { exists }), []);
  assert.deepEqual(cleanFolders([docs], { exists: () => false }), [], "a missing folder is dropped");
  assert.deepEqual(cleanFolders("nope", { exists }), []);
  const many = Array.from({ length: 30 }, (_, index) => path.join(home, `p${index}`));
  assert.equal(cleanFolders(many, { exists }).length, MAX_FOLDERS);
});

test("nothing is watched until a folder is chosen and capture is allowed", () => {
  const t = setup();
  t.watcher.setSettings({ business: enabled, person: consenting });
  assert.equal(t.watchers.size, 0, "no folders chosen: nothing watched");

  const accepted = t.watcher.setFolders([docs], { exists });
  assert.deepEqual(accepted, [docs]);
  assert.equal(t.watchers.size, 1);

  t.watcher.setSettings({ business: { ...enabled, enabled: false }, person: consenting });
  assert.deepEqual(t.closed, [docs], "turning capture off closes the watcher");
  assert.equal(t.watcher.status().watching, 0);
});

test("a saved file is recorded as a masked relative path, with no contents", () => {
  const t = setup();
  t.watcher.setSettings({ business: enabled, person: consenting });
  t.watcher.setFolders([docs], { exists });
  t.touch(docs, "Invoices/acme.xlsx");
  assert.equal(t.appended.length, 1);
  assert.equal(t.appended[0].kind, "file_activity");
  assert.equal(t.appended[0].path, "Documents/Invoices/acme.xlsx");
  assert.equal(t.appended[0].capturedAt, "2026-10-13T09:00:00.000Z");
  assert.deepEqual(Object.keys(t.appended[0]).sort(), ["capturedAt", "kind", "path"]);
});

test("nothing is recorded without consent, while paused, or for private and temporary files", () => {
  const t = setup();
  t.watcher.setFolders([docs], { exists });
  t.watcher.setSettings({ business: enabled, person: { acknowledgedNoticeVersion: null } });
  t.touch(docs, "a.txt");
  assert.equal(t.appended.length, 0, "not acknowledged");

  t.watcher.setSettings({ business: enabled, person: { ...consenting, pausedUntil: "2026-10-13T10:00:00Z" } });
  t.touch(docs, "a.txt");
  assert.equal(t.appended.length, 0, "paused");

  t.watcher.setSettings({ business: enabled, person: consenting });
  t.touch(docs, "~$a.docx");
  t.touch(docs, "prod.env");
  t.touch(docs, "x.tmp");
  t.touch(docs, null);
  assert.equal(t.appended.length, 0, "private, temporary and nameless files");
});

test("the same file is recorded once a minute however often it is saved, and floods are capped", () => {
  const t = setup();
  t.watcher.setSettings({ business: enabled, person: consenting });
  t.watcher.setFolders([docs], { exists });
  for (let index = 0; index < 5; index += 1) t.touch(docs, "a.txt");
  assert.equal(t.appended.length, 1);
  t.advance(61_000);
  t.touch(docs, "a.txt");
  assert.equal(t.appended.length, 2);

  for (let index = 0; index < 200; index += 1) t.touch(docs, `many-${index}.txt`);
  assert.ok(t.appended.length <= 2 + MAX_EVENTS_PER_MINUTE, "a runaway writer cannot flood the buffer");
});

test("changing the chosen folders closes the old watchers and opens the new ones", () => {
  const t = setup();
  const other = path.join(home, "Projects");
  t.watcher.setSettings({ business: enabled, person: consenting });
  t.watcher.setFolders([docs], { exists });
  t.watcher.setFolders([other], { exists });
  assert.deepEqual(t.closed, [docs]);
  assert.deepEqual([...t.watchers.keys()].sort(), [docs, other].sort());
  t.watcher.setFolders([], { exists });
  assert.equal(t.watcher.status().watching, 0);
  t.watcher.stop();
});
