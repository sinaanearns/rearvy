const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createAndroidLink, parseDevices } = require("../lib/android-link.cjs");

const listing = "List of devices attached\r\nusb unauthorized\nabc offline\nemulator-5558 device model:Pixel_6\r\n192.168.1.1:5555 device\n";
test("only authorized devices are offered", () => {
  assert.deepEqual(parseDevices(listing), [
    { serial: "emulator-5558", label: "Pixel 6 (emulator-5558)" },
    { serial: "192.168.1.1:5555", label: "192.168.1.1:5555" },
  ]);
});

function setup(response, packages = "package:com.rearvy.android\n") {
  const calls = [], errors = [], children = [];
  const link = createAndroidLink({
    locate: () => ({ adb: "adb", scrcpy: "scrcpy" }),
    dialog: { showMessageBox: async () => ({ response }), showErrorBox: (_, message) => errors.push(message) },
    execute: async (_, args) => {
      calls.push(args);
      return { stdout: args[0] === "devices" ? listing : packages };
    },
    launch: (_, args) => {
      const child = Object.assign(new EventEmitter(), { args, kill() { this.killed = true; } });
      children.push(child);
      return child;
    },
  });
  return { link, calls, errors, children };
}

test("cancel never contacts an individual device", async () => {
  const { link, calls, children } = setup(2);
  await link.open();
  assert.equal(calls.length, 1);
  assert.equal(children.length, 0);
});

test("rejects similarly named packages", async () => {
  const { link, errors, children } = setup(0, "package:com.rearvy.android.preview");
  await link.open();
  assert.match(errors[0], /Install Rearvy/);
  assert.equal(children.length, 0);
});

test("selection, duplicate prevention, disconnect, recovery and quit", async () => {
  const { link, errors, calls, children } = setup(1);
  await Promise.all([link.open(), link.open()]);
  assert.equal(children.length, 1);
  assert.equal(calls[1][1], "192.168.1.1:5555");
  assert.equal(children[0].args[1], calls[1][1]);
  assert.ok(children[0].args.includes("--no-clipboard-autosync"));
  await link.open();
  assert.ok(children[0].killed);
  children[0].emit("close", 1);
  assert.equal(errors.length, 0);
  await link.open();
  children[1].emit("error", new Error("failed"));
  children[1].emit("close", 1);
  assert.equal(errors.length, 1);
  await link.open();
  link.dispose();
  assert.ok(children[2].killed);
});
