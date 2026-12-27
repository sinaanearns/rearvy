"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");

const { setupWindowsComputerIPC, validateAction, createScreen } = require("./windows-computer-ipc.cjs");

const SIZE = { width: 1280, height: 720 };

test("actions are validated against the screen", () => {
  assert.deepEqual(validateAction({ type: "click", x: 10.4, y: 20 }, SIZE), { type: "click", x: 10, y: 20 });
  assert.throws(() => validateAction({ type: "click", x: 5000, y: 1 }, SIZE), /outside the screen/);
  assert.throws(() => validateAction({ type: "click", x: "a", y: 1 }, SIZE), /must be a number/);
  assert.throws(() => validateAction({ type: "type", text: "" }, SIZE), /Type between/);
  assert.throws(() => validateAction({ type: "press", key: "ctrl+c;rm" }, SIZE), /Press a key/);
  assert.throws(() => validateAction({ type: "format-disk" }, SIZE), /Unknown action/);
  assert.equal(validateAction({ type: "wait", ms: 999999 }, SIZE).ms, 5000);
  assert.equal(validateAction({ type: "scroll", x: 1, y: 1, direction: "down", amount: 99 }, SIZE).amount, 20);
});

test("every channel refuses an untrusted renderer", async () => {
  const handlers = new Map();
  const ipcMain = { handle: (channel, handler) => handlers.set(channel, handler) };
  setupWindowsComputerIPC(ipcMain, {
    isTrustedSender: () => false,
    vm: { preflight: async () => ({}), status: async () => ({}), start: async () => ({}), stop: async () => ({}), remove: async () => ({}), startDocker: async () => ({}), installDocker: async () => ({}) },
    screen: { screenshot: async () => ({}), act: async () => ({}), close() {} },
  });
  assert.equal(handlers.size, 9);
  for (const handler of handlers.values()) await assert.rejects(handler({}), /untrusted renderer/);
});

test("the screen reconnects after the VM drops it and runs validated actions", async () => {
  const sent = [];
  let connects = 0;
  const createClient = () => {
    connects += 1;
    let connected = true;
    return {
      connect: async () => {},
      get connected() {
        return connected;
      },
      size: SIZE,
      click: async (x, y) => sent.push(["click", x, y]),
      screenshot: async () => ({ width: 1280, height: 720, jpegBase64: "x" }),
      close() {
        connected = false;
      },
      drop() {
        connected = false;
      },
    };
  };
  const screen = createScreen({ createClient });
  await screen.act({ type: "click", x: 3, y: 4 });
  assert.deepEqual(sent, [["click", 3, 4]]);
  await screen.screenshot();
  assert.equal(connects, 1);
  screen.close();
  await screen.screenshot();
  assert.equal(connects, 2);
  await assert.rejects(screen.act({ type: "click", x: 9999, y: 1 }), /outside the screen/);
});
