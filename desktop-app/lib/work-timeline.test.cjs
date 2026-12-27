"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { createWorkCaptureStore } = require("./work-capture-store.cjs");
const { MIN_DWELL_MS, createWorkTimeline } = require("./work-timeline.cjs");

const enabled = { enabled: true, noticeVersion: 1, excludedApps: [] };
const consenting = { acknowledgedNoticeVersion: 1 };

function setup() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "rearvy-capture-"));
  let time = new Date("2026-10-13T09:00:00Z").getTime();
  const clock = () => new Date(time);
  const advance = (ms) => {
    time += ms;
  };
  const store = createWorkCaptureStore({ directory, now: clock });
  let emit = null;
  let stopped = false;
  const timeline = createWorkTimeline({
    store,
    now: clock,
    probe: (onWindow) => {
      emit = onWindow;
      return {
        stop() {
          stopped = true;
        },
      };
    },
  });
  return {
    directory,
    store,
    timeline,
    advance,
    focus: (app, title = "") => emit({ app, title }),
    wasStopped: () => stopped,
    cleanup: () => fs.rmSync(directory, { recursive: true, force: true }),
  };
}

test("an allowed stretch is recorded with its duration, and the title is masked", () => {
  const t = setup();
  try {
    t.timeline.setSettings({ business: enabled, person: consenting });
    t.timeline.start();
    t.focus("EXCEL", "Budget password=hunter2.xlsx");
    t.advance(30_000);
    t.focus("chrome", "Inbox");

    const [event, ...rest] = t.store.list();
    assert.equal(rest.length, 0, "the stretch still in progress is not recorded yet");
    assert.equal(event.kind, "app_focus");
    assert.equal(event.app, "excel");
    assert.equal(event.title, "Budget password=[redacted]");
    assert.equal(event.durationMs, 30_000);
    assert.equal(event.capturedAt, "2026-10-13T09:00:00.000Z");
  } finally {
    t.cleanup();
  }
});

test("nothing is recorded before settings arrive, before consent, or while capture is off", () => {
  const t = setup();
  try {
    t.timeline.start();
    t.focus("excel");
    t.advance(10_000);
    t.focus("word");
    assert.equal(t.store.list().length, 0, "unknown settings record nothing");

    t.timeline.setSettings({ business: enabled, person: { acknowledgedNoticeVersion: null } });
    t.focus("excel");
    t.advance(10_000);
    t.focus("word");
    assert.equal(t.store.list().length, 0, "no acknowledgement records nothing");

    t.timeline.setSettings({ business: { ...enabled, enabled: false }, person: consenting });
    t.focus("excel");
    t.advance(10_000);
    t.focus("word");
    assert.equal(t.store.list().length, 0, "business off records nothing");
  } finally {
    t.cleanup();
  }
});

test("time before the person acknowledged is never recorded retroactively", () => {
  const t = setup();
  try {
    t.timeline.setSettings({ business: enabled, person: { acknowledgedNoticeVersion: null } });
    t.timeline.start();
    t.focus("excel");
    t.advance(60_000);
    // They acknowledge while Excel is still in front.
    t.timeline.setSettings({ business: enabled, person: consenting });
    t.advance(60_000);
    t.focus("word");
    assert.equal(t.store.list().length, 0, "the Excel stretch began before consent");

    t.advance(20_000);
    t.focus("excel");
    assert.equal(t.store.list().length, 1, "the Word stretch that began after consent is recorded");
    assert.equal(t.store.list()[0].app, "word");
  } finally {
    t.cleanup();
  }
});

test("pausing drops the stretch in progress instead of saving it", () => {
  const t = setup();
  try {
    t.timeline.setSettings({ business: enabled, person: consenting });
    t.timeline.start();
    t.focus("excel");
    t.advance(20_000);
    t.timeline.setSettings({ business: enabled, person: { ...consenting, pausedUntil: "2026-10-13T10:00:00Z" } });
    t.advance(20_000);
    t.focus("word");
    assert.equal(t.store.list().length, 0);
  } finally {
    t.cleanup();
  }
});

test("sensitive apps and very short glances are not recorded", () => {
  const t = setup();
  try {
    t.timeline.setSettings({ business: enabled, person: consenting });
    t.timeline.start();
    t.focus("1Password");
    t.advance(60_000);
    t.focus("WhatsApp");
    t.advance(60_000);
    t.focus("excel");
    t.advance(MIN_DWELL_MS - 1);
    t.focus("word");
    assert.equal(t.store.list().length, 0);
  } finally {
    t.cleanup();
  }
});

test("turning capture off deletes what was buffered, and stopping releases the probe", () => {
  const t = setup();
  try {
    t.timeline.setSettings({ business: enabled, person: consenting });
    t.timeline.start();
    t.focus("excel");
    t.advance(15_000);
    t.focus("word");
    assert.equal(t.store.list().length, 1);

    t.timeline.setSettings({ business: { ...enabled, enabled: false }, person: consenting });
    assert.equal(t.store.list().length, 0);

    t.timeline.stop();
    assert.equal(t.wasStopped(), true);
    assert.deepEqual(t.timeline.status(), { running: false, capturing: false, configured: true });
  } finally {
    t.cleanup();
  }
});

test("the store survives a torn line, prunes old and distilled events, and clears", () => {
  const t = setup();
  try {
    t.store.append({ kind: "app_focus", app: "a", title: "", capturedAt: "2026-10-13T08:00:00Z", durationMs: 5_000 });
    t.store.append({ kind: "app_focus", app: "b", title: "", capturedAt: "2026-10-13T08:59:00Z", durationMs: 5_000 });
    fs.appendFileSync(t.store.filePath, '{"id":"torn');
    assert.equal(t.store.list().length, 2);

    assert.equal(t.store.prune({ distilledThrough: "2026-10-13T08:30:00Z" }), 1);
    assert.deepEqual(t.store.list().map((event) => event.app), ["b"]);

    t.advance(73 * 3_600_000);
    assert.equal(t.store.prune(), 1, "anything older than 72 hours goes even if never distilled");
    t.store.append({ kind: "app_focus", app: "c", title: "", capturedAt: "2026-10-16T09:00:00Z", durationMs: 5_000 });
    t.store.clear();
    assert.equal(t.store.list().length, 0);
  } finally {
    t.cleanup();
  }
});

test("pending events can be peeked for upload and removed only once confirmed", () => {
  const t = setup();
  try {
    for (const app of ["a", "b", "c"]) {
      t.store.append({ kind: "app_focus", app, title: "", capturedAt: "2026-10-13T08:59:00Z", durationMs: 5_000 });
    }
    const peeked = t.store.peek(2);
    assert.deepEqual(peeked.map((event) => event.app), ["a", "b"], "oldest first, limited");
    assert.equal(t.store.list().length, 3, "peeking removes nothing");

    assert.equal(t.store.remove([peeked[0].id, "not-an-event", 42]), 1);
    assert.deepEqual(t.store.list().map((event) => event.app), ["b", "c"]);
    assert.equal(t.store.remove([]), 0);
    assert.equal(t.store.peek(1000).length, 2, "the limit is capped at 200 and never exceeds what exists");
  } finally {
    t.cleanup();
  }
});
