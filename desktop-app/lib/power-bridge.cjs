"use strict";

const { execFile } = require("node:child_process");

/**
 * Battery notices for the notch. The island appears only for a low battery
 * that is not charging; a desktop PC without a battery reports nothing and the
 * source stays hidden. Windows only, and only after the user allows it.
 * Charge is read about once a minute, plus immediately when the PC is plugged
 * in or unplugged.
 */

const POLL_MS = 60_000;
const SHOW_AT_OR_BELOW = 20;
/** Hysteresis: once shown, the notice stays until the charge recovers past this. */
const HIDE_ABOVE = 25;

const BATTERY_SCRIPT = `
$ErrorActionPreference = 'Stop'
$battery = Get-CimInstance -ClassName Win32_Battery | Select-Object -First 1
if ($battery) {
  @{ percent = $battery.EstimatedChargeRemaining; status = $battery.BatteryStatus } | ConvertTo-Json -Compress
} else { '{"percent":null}' }
`;

/** BatteryStatus codes that mean the battery is being drawn down. */
const DISCHARGING = new Set([1, 4, 5]);

function parseBattery(output) {
  let data;
  try {
    data = JSON.parse(String(output).trim());
  } catch {
    return null;
  }
  const percent = data?.percent;
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) return null;
  return { percent: Math.round(percent), discharging: DISCHARGING.has(data.status) };
}

/** Pure decision, so the thresholds are testable without a battery. */
function decideBatteryNotice(reading, { onBatteryPower, wasShown }) {
  if (!reading) return false;
  const discharging = onBatteryPower ?? reading.discharging;
  if (!discharging) return false;
  return wasShown ? reading.percent <= HIDE_ABOVE : reading.percent <= SHOW_AT_OR_BELOW;
}

function createPowerBridge({
  platform = process.platform,
  hub,
  isAllowed,
  powerMonitor,
  execFileProcess = execFile,
  now = () => Date.now(),
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  log = console,
} = {}) {
  const supported = platform === "win32";
  let running = false;
  let timer = null;
  let shown = false;
  let polling = false;
  const listeners = [];

  function read() {
    return new Promise((resolve) => {
      execFileProcess(
        "powershell.exe",
        ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Buffer.from(BATTERY_SCRIPT, "utf16le").toString("base64")],
        { windowsHide: true, timeout: 8000 },
        (error, stdout) => resolve(error ? null : parseBattery(stdout))
      );
    });
  }

  async function poll() {
    if (!running || polling) return;
    polling = true;
    try {
      const reading = await read();
      if (!running) return;
      let onBatteryPower;
      try {
        onBatteryPower = typeof powerMonitor?.isOnBatteryPower === "function" ? powerMonitor.isOnBatteryPower() : undefined;
      } catch {
        onBatteryPower = undefined;
      }
      shown = decideBatteryNotice(reading, { onBatteryPower, wasShown: shown });
      if (shown && reading) {
        hub.publish({
          id: "power:battery",
          kind: "device",
          source: "power",
          status: "waiting",
          title: `Battery low · ${reading.percent}%`,
          detail: "This PC is running on battery. Plug in soon to avoid losing your work.",
          actions: [],
          updatedAt: now(),
        });
      } else {
        hub.clear("power:battery");
      }
    } catch (error) {
      log.warn?.("[Rearvy] Battery status unavailable:", error?.message || error);
    } finally {
      polling = false;
      if (running) {
        clearTimer(timer);
        timer = setTimer(() => void poll(), POLL_MS);
        timer?.unref?.();
      }
    }
  }

  function attach(event) {
    if (typeof powerMonitor?.on !== "function") return;
    const listener = () => void poll();
    powerMonitor.on(event, listener);
    listeners.push([event, listener]);
  }

  return {
    supported,
    sync() {
      const wanted = supported && isAllowed();
      if (wanted && !running) {
        running = true;
        attach("on-ac");
        attach("on-battery");
        void poll();
      } else if (!wanted && running) {
        this.stop();
      }
    },
    stop() {
      running = false;
      clearTimer(timer);
      timer = null;
      shown = false;
      for (const [event, listener] of listeners.splice(0)) powerMonitor?.removeListener?.(event, listener);
      hub.clear("power:battery");
    },
  };
}

module.exports = { createPowerBridge, parseBattery, decideBatteryNotice, SHOW_AT_OR_BELOW, HIDE_ABOVE };
