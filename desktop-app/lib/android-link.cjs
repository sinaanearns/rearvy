const { execFile, spawn } = require("node:child_process");
const { existsSync } = require("node:fs");
const path = require("node:path");
const { promisify } = require("node:util");

const run = promisify(execFile);
const packageName = "com.rearvy.android";

function parseDevices(output) {
  const devices = [];
  for (const line of output.split(/\r?\n/)) {
    const match = /^([\w.:[\]-]+)\s+device(?:\s|$)/.exec(line);
    if (!match) continue;
    const model = line.match(/\bmodel:([\w.-]+)/)?.[1]?.replaceAll("_", " ");
    devices.push({ serial: match[1], label: model ? model + " (" + match[1] + ")" : match[1] });
  }
  return devices;
}

function findTools() {
  const local = process.env.LOCALAPPDATA;
  const scrcpy = [
    path.join(local, "Rearvy", "tools", "scrcpy-win64-v5.2", "scrcpy.exe"),
    path.join(local, "Microsoft", "WinGet", "Links", "scrcpy.exe"),
    ...(process.env.PATH || "").split(";").filter(path.isAbsolute).map(dir => path.join(dir, "scrcpy.exe")),
  ].find(file => existsSync(file));
  if (!scrcpy) throw new Error("Install scrcpy with winget install --exact Genymobile.scrcpy, then restart Rearvy.");
  const adb = [
    path.join(local, "Android", "Sdk", "platform-tools", "adb.exe"),
    path.join(path.dirname(require("node:fs").realpathSync(scrcpy)), "adb.exe"),
  ].find(file => existsSync(file));
  if (!adb) throw new Error("Install Android SDK Platform-Tools or extract the full scrcpy Windows archive.");
  return { adb, scrcpy };
}

function createAndroidLink({ dialog, locate = findTools, execute = run, launch = spawn }) {
  let active;
  let busy = false;
  let disposed = false;
  const report = message => {
    if (!disposed) dialog.showErrorBox("Rearvy for Android", message);
  };

  async function open() {
    if (busy || disposed) return;
    busy = true;
    try {
      if (active) {
        const current = active;
        const { response } = await dialog.showMessageBox({
          message: "Rearvy for Android is open",
          detail: "Disconnecting closes the Android window. Save any unfinished work first.",
          buttons: ["Keep open", "Disconnect"], cancelId: 0,
        });
        if (response === 1 && active === current) current.kill();
        return;
      }
      const { adb, scrcpy } = locate();
      const options = { windowsHide: true, timeout: 12000 };
      const devices = parseDevices((await execute(adb, ["devices", "-l"], options)).stdout);
      if (disposed) return;
      if (!devices.length) {
        report("Connect an unlocked phone by USB and authorize USB debugging on this computer, or start an Android emulator. Then try again.");
        return;
      }
      const { response } = await dialog.showMessageBox({
        title: "Rearvy for Android",
        message: "Choose an Android device",
        detail: "Click, scroll and type on a separate Android display. Other apps you open there may also be visible. Close the window to disconnect.",
        buttons: [...devices.map(device => device.label), "Cancel"],
        cancelId: devices.length, defaultId: devices.length, noLink: true,
      });
      const device = devices[response];
      if (!device || disposed) return;
      const { stdout } = await execute(adb, ["-s", device.serial, "shell", "pm", "list", "packages", packageName], options);
      if (disposed) return;
      if (!stdout.split(/\r?\n/).includes("package:" + packageName)) {
        report("Install Rearvy on the selected Android device and try again.");
        return;
      }
      const child = launch(scrcpy, [
        "-s", device.serial, "--new-display=720x1280/320", "--start-app=" + packageName,
        "--no-audio", "--no-clipboard-autosync", "--no-vd-system-decorations",
        "--window-title=Rearvy for Android - " + device.serial, "--window-height=640",
      ], { windowsHide: true, env: { ...process.env, ADB: adb }, stdio: "ignore" });
      active = child;
      function finish(failed) {
        if (active !== child) return;
        active = null;
        if (failed && !child.killed) report("Android disconnected or could not open a separate display. Check the device connection and scrcpy version, then try again.");
      }
      child.once("error", () => finish(true));
      child.once("close", code => finish(code !== 0));
    } catch (error) {
      report(error.message);
    } finally {
      busy = false;
    }
  }

  return { open, dispose() { disposed = true; active?.kill(); } };
}

module.exports = { createAndroidLink, parseDevices };
