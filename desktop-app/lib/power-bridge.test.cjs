"use strict";

const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const test = require("node:test");
const { createIslandHub } = require("./island-hub.cjs");
const { createPowerBridge, decideBatteryNotice, parseBattery, SHOW_AT_OR_BELOW, HIDE_ABOVE } = require("./power-bridge.cjs");

test("parsing a battery reading", () => {
  assert.deepEqual(parseBattery('{"percent":14,"status":1}'), { percent: 14, discharging: true });
  assert.deepEqual(parseBattery('{"percent":80,"status":2}'), { percent: 80, discharging: false });
  assert.equal(parseBattery('{"percent":null}'), null, "a PC without a battery reports nothing");
  assert.equal(parseBattery("not json"), null);
  assert.equal(parseBattery('{"percent":140}'), null);
});

test("the notice shows only for a low, discharging battery, with hysteresis", () => {
  const low = { percent: SHOW_AT_OR_BELOW, discharging: true };
  assert.equal(decideBatteryNotice(low, { wasShown: false }), true);
  assert.equal(decideBatteryNotice({ percent: SHOW_AT_OR_BELOW + 1, discharging: true }, { wasShown: false }), false);
  assert.equal(decideBatteryNotice({ percent: SHOW_AT_OR_BELOW + 3, discharging: true }, { wasShown: true }), true, "stays until clearly recovered");
  assert.equal(decideBatteryNotice({ percent: HIDE_ABOVE + 1, discharging: true }, { wasShown: true }), false);
  assert.equal(decideBatteryNotice(low, { onBatteryPower: false, wasShown: false }), false, "plugged in");
  assert.equal(decideBatteryNotice({ percent: 10, discharging: false }, { wasShown: false }), false, "charging");
  assert.equal(decideBatteryNotice({ percent: 10, discharging: false }, { onBatteryPower: true, wasShown: false }), true, "the OS power state wins");
  assert.equal(decideBatteryNotice(null, { wasShown: true }), false);
});

function harness({ platform = "win32", allowed = true, output = '{"percent":14,"status":1}', onBattery } = {}) {
  const timers = [];
  const hub = createIslandHub({ send() {}, setTimer: (fn) => { const t = { fn, cleared: false, unref() {} }; timers.push(t); return t; }, clearTimer: (t) => { if (t) t.cleared = true; }, log: { warn() {} } });
  const monitor = new EventEmitter();
  monitor.isOnBatteryPower = () => onBattery;
  let reads = 0;
  const state = { allowed, output };
  const bridge = createPowerBridge({
    platform, hub, powerMonitor: monitor,
    isAllowed: () => state.allowed,
    execFileProcess: (command, args, options, callback) => { reads += 1; callback(null, state.output); },
    setTimer: (fn) => { const t = { fn, cleared: false, unref() {} }; timers.push(t); return t; },
    clearTimer: (t) => { if (t) t.cleared = true; },
    log: { warn() {} },
  });
  return { bridge, hub, monitor, state, reads: () => reads };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("a low battery on battery power produces the device notice with the real charge", async () => {
  const h = harness({ onBattery: true });
  h.bridge.sync();
  await settle();
  const [notice] = h.hub.snapshot();
  assert.equal(notice.id, "power:battery");
  assert.equal(notice.title, "Battery low · 14%");
  assert.equal(notice.kind, "device");
  assert.equal(notice.actions.length, 0);
});

test("plugging in removes the notice immediately", async () => {
  const h = harness({ onBattery: true });
  h.bridge.sync();
  await settle();
  assert.equal(h.hub.snapshot().length, 1);
  h.state.output = '{"percent":14,"status":2}';
  h.monitor.isOnBatteryPower = () => false;
  h.monitor.emit("on-ac");
  await settle();
  assert.equal(h.hub.snapshot().length, 0);
});

test("without a battery, without consent or off Windows the source stays hidden and unread", async () => {
  const none = harness({ output: '{"percent":null}' });
  none.bridge.sync();
  await settle();
  assert.equal(none.hub.snapshot().length, 0);

  const denied = harness({ allowed: false });
  denied.bridge.sync();
  await settle();
  assert.equal(denied.reads(), 0, "no battery reads without the user's consent");

  const mac = harness({ platform: "darwin" });
  mac.bridge.sync();
  await settle();
  assert.equal(mac.reads(), 0);
  assert.equal(mac.bridge.supported, false);
});

test("revoking consent clears the notice and stops listening for power events", async () => {
  const h = harness({ onBattery: true });
  h.bridge.sync();
  await settle();
  h.state.allowed = false;
  h.bridge.sync();
  assert.equal(h.hub.snapshot().length, 0);
  assert.equal(h.monitor.listenerCount("on-ac"), 0);
  assert.equal(h.monitor.listenerCount("on-battery"), 0);
});
