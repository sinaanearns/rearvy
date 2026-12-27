const path = require("node:path");

const DOCK_ONLY_ARG = "--rearvy-dock-only";

function isDockOnlyLaunch(argv) {
  return Array.isArray(argv) && argv.includes(DOCK_ONLY_ARG);
}

function websiteStartupPolicy({ isPackaged, isLocal, runtimeStarted, dockOnly }) {
  const keepLocal = isPackaged && isLocal && (runtimeStarted || dockOnly);
  return { keepLocal, startupUrlWaitMs: keepLocal ? 60000 : 3000 };
}

function applyBackgroundWebsiteFallback({ isPackaged, keepLocal, appUrl, remoteFallback, env = process.env }) {
  if (!isPackaged || keepLocal || appUrl === remoteFallback) return false;
  env.REARVY_DESKTOP_APP_URL = remoteFallback;
  return true;
}

function shouldOpenMainWindowForSecondInstance(argv, hasOpenTarget = false) {
  return !isDockOnlyLaunch(argv) || hasOpenTarget;
}

function sameWindowsExecutable(left, right) {
  return typeof left === "string" &&
    typeof right === "string" &&
    path.win32.normalize(left).toLowerCase() === path.win32.normalize(right).toLowerCase();
}

function registerWindowsDockStartup(app, { platform = process.platform, executablePath = process.execPath } = {}) {
  if (platform !== "win32" || !app.isPackaged) {
    return "not-applicable";
  }

  const args = [DOCK_ONLY_ARG];
  const settings = app.getLoginItemSettings({ path: executablePath, args });
  const matchingItems = (settings.launchItems || []).filter((item) =>
    sameWindowsExecutable(item.path, executablePath)
  );

  // Respect an explicit change in Windows Startup apps, including an older
  // Rearvy entry whose arguments predate the dock-only launch mode.
  if (matchingItems.some((item) => item.enabled === false)) {
    return "disabled-by-user";
  }
  if (settings.openAtLogin) {
    return "already-registered";
  }

  app.setLoginItemSettings({
    openAtLogin: true,
    path: executablePath,
    args,
  });
  return "registered";
}

module.exports = {
  DOCK_ONLY_ARG,
  websiteStartupPolicy,
  applyBackgroundWebsiteFallback,
  isDockOnlyLaunch,
  registerWindowsDockStartup,
  shouldOpenMainWindowForSecondInstance,
};
