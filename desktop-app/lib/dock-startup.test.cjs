const assert = require("node:assert/strict");
const test = require("node:test");
const {
  DOCK_ONLY_ARG,
  websiteStartupPolicy,
  applyBackgroundWebsiteFallback,
  isDockOnlyLaunch,
  registerWindowsDockStartup,
  shouldOpenMainWindowForSecondInstance,
} = require("./dock-startup.cjs");

test("a failed background health check cannot redirect a deferred local dock", async () => {
  const env = { REARVY_DESKTOP_APP_URL: "http://127.0.0.1:3010/login" };
  let markDockReady;
  const dockReady = new Promise((resolve) => { markDockReady = resolve; });
  const createAfterReady = dockReady.then(() => new URL("/dictation-overlay", env.REARVY_DESKTOP_APP_URL).href);

  const changed = applyBackgroundWebsiteFallback({
    isPackaged: true,
    keepLocal: true,
    appUrl: env.REARVY_DESKTOP_APP_URL,
    remoteFallback: "https://www.rearvy.com",
    env,
  });
  markDockReady();

  assert.equal(changed, false);
  assert.equal(await createAfterReady, "http://127.0.0.1:3010/dictation-overlay");
});

test("cold local startup protects the main window and dock from a second redirect", () => {
  for (const dockOnly of [false, true]) {
    const env = { REARVY_DESKTOP_APP_URL: "http://127.0.0.1:3010/login" };
    const policy = websiteStartupPolicy({ isPackaged: true, isLocal: true, runtimeStarted: true, dockOnly });
    assert.deepEqual(policy, { keepLocal: true, startupUrlWaitMs: 60000 });
    assert.equal(applyBackgroundWebsiteFallback({
      ...policy, isPackaged: true, appUrl: env.REARVY_DESKTOP_APP_URL,
      remoteFallback: "https://www.rearvy.com", env,
    }), false);
    assert.equal(env.REARVY_DESKTOP_APP_URL, "http://127.0.0.1:3010/login");
  }
});

test("launches without a bundled runtime retain the background remote fallback", () => {
  const env = { REARVY_DESKTOP_APP_URL: "http://127.0.0.1:3010/login" };
  assert.equal(applyBackgroundWebsiteFallback({
    isPackaged: true,
    ...websiteStartupPolicy({ isPackaged: true, isLocal: true, runtimeStarted: false, dockOnly: false }),
    appUrl: env.REARVY_DESKTOP_APP_URL,
    remoteFallback: "https://www.rearvy.com",
    env,
  }), true);
  assert.equal(env.REARVY_DESKTOP_APP_URL, "https://www.rearvy.com");
});

function createApp(settings, isPackaged = true) {
  const calls = [];
  return {
    isPackaged,
    calls,
    getLoginItemSettings(options) {
      calls.push(["get", options]);
      return settings;
    },
    setLoginItemSettings(options) {
      calls.push(["set", options]);
    },
  };
}

test("dock-only mode requires the exact startup switch", () => {
  assert.equal(isDockOnlyLaunch(["Rearvy.exe", DOCK_ONLY_ARG]), true);
  assert.equal(isDockOnlyLaunch(["Rearvy.exe"]), false);
  assert.equal(isDockOnlyLaunch(["Rearvy.exe", `${DOCK_ONLY_ARG}=false`]), false);
});

test("a shortcut opens the existing dock process without opening for a duplicate login launch", () => {
  assert.equal(shouldOpenMainWindowForSecondInstance(["Rearvy.exe", DOCK_ONLY_ARG]), false);
  assert.equal(shouldOpenMainWindowForSecondInstance(["Rearvy.exe"]), true);
  assert.equal(shouldOpenMainWindowForSecondInstance(["Rearvy.exe", DOCK_ONLY_ARG], true), true);
});

test("packaged Windows app registers a dock-only login item", () => {
  const app = createApp({ openAtLogin: false, launchItems: [] });
  const executablePath = "C:\\Program Files\\Rearvy\\Rearvy.exe";

  assert.equal(registerWindowsDockStartup(app, { platform: "win32", executablePath }), "registered");
  assert.deepEqual(app.calls, [
    ["get", { path: executablePath, args: [DOCK_ONLY_ARG] }],
    ["set", { openAtLogin: true, path: executablePath, args: [DOCK_ONLY_ARG] }],
  ]);
});

test("existing login item is kept without rewriting it", () => {
  const app = createApp({ openAtLogin: true, launchItems: [] });
  assert.equal(registerWindowsDockStartup(app, { platform: "win32" }), "already-registered");
  assert.equal(app.calls.length, 1);
});

test("a disabled Windows startup item stays disabled", () => {
  const executablePath = "C:\\Users\\Sinaan\\AppData\\Local\\Programs\\Rearvy\\Rearvy.exe";
  const app = createApp({
    openAtLogin: false,
    launchItems: [{ path: executablePath.toLowerCase(), args: [], enabled: false }],
  });

  assert.equal(
    registerWindowsDockStartup(app, { platform: "win32", executablePath }),
    "disabled-by-user"
  );
  assert.equal(app.calls.length, 1);
});

test("an older enabled Rearvy login item receives the dock-only switch", () => {
  const executablePath = "C:\\Program Files\\Rearvy\\Rearvy.exe";
  const app = createApp({
    openAtLogin: false,
    launchItems: [{ path: executablePath, args: [], enabled: true }],
  });

  assert.equal(registerWindowsDockStartup(app, { platform: "win32", executablePath }), "registered");
  assert.deepEqual(app.calls[1][1].args, [DOCK_ONLY_ARG]);
});

test("development and other platforms do not alter system startup", () => {
  const development = createApp({ openAtLogin: false }, false);
  const mac = createApp({ openAtLogin: false });
  assert.equal(registerWindowsDockStartup(development, { platform: "win32" }), "not-applicable");
  assert.equal(registerWindowsDockStartup(mac, { platform: "darwin" }), "not-applicable");
  assert.deepEqual(development.calls, []);
  assert.deepEqual(mac.calls, []);
});
