"use strict";

/**
 * Electron IPC for the user's own Windows computer (see windows-vm.cjs). Only the main Rearvy window may call it.
 * The agent never gets a path to the user's real PC from here: every call lands inside the Windows virtual machine,
 * and the screen it looks at is that machine's, reached over loopback.
 */

const { createRfbClient } = require("./rfb-client.cjs");
const { createWindowsVm, SCREEN_PORT } = require("./windows-vm.cjs");

const MAX_TYPE_CHARS = 2000;
const MAX_WAIT_MS = 5000;

function integer(value, name) {
  if (!Number.isFinite(value)) throw new Error(`${name} must be a number.`);
  return Math.round(value);
}

/** Checks one action from the agent and returns it in a shape the screen client can run. */
function validateAction(raw, size) {
  if (!raw || typeof raw !== "object") throw new Error("An action is required.");
  const point = (source, label) => {
    const x = integer(source?.x, `${label} x`);
    const y = integer(source?.y, `${label} y`);
    if (x < 0 || y < 0 || x >= size.width || y >= size.height) throw new Error(`${label} is outside the screen.`);
    return { x, y };
  };
  switch (raw.type) {
    case "click":
    case "double_click":
    case "right_click":
    case "move":
      return { type: raw.type, ...point(raw, "The point") };
    case "scroll": {
      const direction = raw.direction === "up" ? "up" : raw.direction === "down" ? "down" : null;
      if (!direction) throw new Error("Scroll up or down.");
      return { type: "scroll", ...point(raw, "The point"), direction, amount: Math.max(1, Math.min(20, integer(raw.amount ?? 3, "amount"))) };
    }
    case "drag":
      return { type: "drag", from: point(raw.from, "The start"), to: point(raw.to, "The end") };
    case "type": {
      if (typeof raw.text !== "string" || raw.text.length === 0 || raw.text.length > MAX_TYPE_CHARS) throw new Error(`Type between 1 and ${MAX_TYPE_CHARS} characters.`);
      return { type: "type", text: raw.text };
    }
    case "press": {
      if (typeof raw.key !== "string" || !/^[A-Za-z0-9+_\-]{1,40}$/.test(raw.key)) throw new Error("Press a key such as enter or ctrl+c.");
      return { type: "press", key: raw.key };
    }
    case "wait":
      return { type: "wait", ms: Math.max(0, Math.min(MAX_WAIT_MS, integer(raw.ms ?? 1000, "ms"))) };
    default:
      throw new Error("Unknown action.");
  }
}

async function runAction(client, action) {
  switch (action.type) {
    case "click": return client.click(action.x, action.y);
    case "double_click": return client.click(action.x, action.y, { count: 2 });
    case "right_click": return client.click(action.x, action.y, { button: "right" });
    case "move": return client.move(action.x, action.y);
    case "scroll": return client.scroll(action.x, action.y, action.direction, action.amount);
    case "drag": return client.drag(action.from, action.to);
    case "type": return client.type(action.text);
    case "press": return client.press(action.key);
    case "wait": return new Promise((resolve) => setTimeout(resolve, action.ms));
    default: throw new Error("Unknown action.");
  }
}

/** The one screen connection, opened when first needed and reopened if the VM restarts. */
function createScreen({ nativeImage, createClient = createRfbClient } = {}) {
  let client = null;
  async function connected() {
    if (client?.connected) return client;
    client?.close();
    const toJpeg = nativeImage
      ? async (bgra, width, height, quality) => nativeImage.createFromBitmap(bgra, { width, height }).toJPEG(quality)
      : undefined;
    client = createClient({ port: SCREEN_PORT, toJpeg });
    await client.connect();
    return client;
  }
  return {
    async screenshot(options) {
      return (await connected()).screenshot(options);
    },
    async act(raw) {
      const active = await connected();
      const action = validateAction(raw, active.size);
      await runAction(active, action);
      return { ok: true };
    },
    close() {
      client?.close();
      client = null;
    },
  };
}

function setupWindowsComputerIPC(ipcMain, { isTrustedSender, nativeImage, vm = createWindowsVm(), screen = createScreen({ nativeImage }) } = {}) {
  if (!ipcMain || typeof ipcMain.handle !== "function") throw new TypeError("ipcMain.handle is required.");
  const guarded = (handler) => async (event, ...args) => {
    if (typeof isTrustedSender === "function" && !isTrustedSender(event)) throw new Error("Windows computer request rejected from an untrusted renderer.");
    return handler(...args);
  };
  ipcMain.handle("desktop:windows-vm:preflight", guarded(() => vm.preflight()));
  ipcMain.handle("desktop:windows-vm:status", guarded(() => vm.status()));
  ipcMain.handle("desktop:windows-vm:start-docker", guarded(() => vm.startDocker()));
  ipcMain.handle("desktop:windows-vm:install-docker", guarded(() => vm.installDocker()));
  ipcMain.handle("desktop:windows-vm:start", guarded(() => vm.start()));
  ipcMain.handle("desktop:windows-vm:stop", guarded(async () => {
    screen.close();
    return vm.stop();
  }));
  ipcMain.handle("desktop:windows-vm:remove", guarded(async () => {
    screen.close();
    return vm.remove();
  }));
  ipcMain.handle("desktop:windows-vm:screenshot", guarded((options) => screen.screenshot(options)));
  ipcMain.handle("desktop:windows-vm:act", guarded((action) => screen.act(action)));
  return { screen, vm };
}

module.exports = { setupWindowsComputerIPC, validateAction, createScreen };
