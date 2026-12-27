const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const test = require("node:test");

const { createPartnerWorkspaceLauncher } = require("./partner-workspace.cjs");

const payload = {
  appId: "crm",
  ticket: "t".repeat(43),
  launchId: "l".repeat(43),
  closeSecret: "c".repeat(43),
};

test("a partner runs in an isolated desktop window and receives its bootstrap ticket by POST", async (t) => {
  const windows = [];
  const clearStorageData = t.mock.fn(async () => {});
  const notify = t.mock.method(globalThis, "fetch", async () => new Response());
  class Window extends EventEmitter {
    constructor(options) {
      super();
      windows.push(this);
      this.options = options;
      this.webContents = new EventEmitter();
      this.webContents.setWindowOpenHandler = (handler) => { this.popup = handler; };
      this.webContents.session = {
        clearStorageData,
        setPermissionRequestHandler: t.mock.fn(),
        setPermissionCheckHandler: t.mock.fn(),
      };
      this.loadURL = t.mock.fn(async () => {});
    }
    isDestroyed() { return false; }
    destroy() { this.emit("closed"); }
  }
  const issuer = "https://rearvy.example";
  const launcher = createPartnerWorkspaceLauncher(Window, issuer);
  const parent = {};
  await launcher.open(parent, payload);

  const [view] = windows;
  assert.equal(view.options.parent, parent);
  assert.equal(view.options.webPreferences.preload, undefined);
  assert.equal(view.options.webPreferences.sandbox, true);
  assert.equal(view.options.webPreferences.contextIsolation, true);
  assert.equal(view.options.webPreferences.nodeIntegration, false);
  assert.equal(view.options.webPreferences.partition, "rearvy-partner-" + payload.launchId);
  assert.deepEqual(view.popup(), { action: "deny" });
  const [url, options] = view.loadURL.mock.calls[0].arguments;
  assert.equal(url, issuer + "/api/partner-apps/desktop");
  assert.deepEqual(Object.fromEntries(new URLSearchParams(options.postData[0].bytes.toString())), {
    appId: payload.appId, ticket: payload.ticket,
  });

  launcher.closeAll();
  assert.equal(clearStorageData.mock.callCount(), 1);
  const [closeUrl, closeOptions] = notify.mock.calls[0].arguments;
  assert.equal(closeUrl, issuer + "/api/partner-apps/close");
  assert.deepEqual(JSON.parse(closeOptions.body), { launchId: payload.launchId, closeSecret: payload.closeSecret });
});

test("renderer input cannot select a destination or open a malformed launch", async () => {
  function unexpectedWindow() { throw new Error("Window should not exist"); }
  const launcher = createPartnerWorkspaceLauncher(unexpectedWindow);
  await assert.rejects(launcher.open({}, { ...payload, ticket: "broken", origin: "https://example.test" }), /Invalid workspace launch/);
  const insecure = createPartnerWorkspaceLauncher(unexpectedWindow, "http://rearvy.example");
  await assert.rejects(insecure.open({}, payload), /Invalid partner service/);
});
