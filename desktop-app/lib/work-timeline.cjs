"use strict";

const { spawn } = require("node:child_process");

const { evaluateCapture, normalizeAppName, sanitizeWindowTitle } = require("./work-capture-rules.cjs");

/** Windows: prints one JSON line {app,title} each time the foreground window changes. */
const FOREGROUND_SCRIPT = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class RearvyFg {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
}
"@
$last = ""
while ($true) {
  $h = [RearvyFg]::GetForegroundWindow()
  if ($h -ne [IntPtr]::Zero) {
    $sb = New-Object System.Text.StringBuilder 256
    [void][RearvyFg]::GetWindowText($h, $sb, 256)
    $procId = [uint32]0
    [void][RearvyFg]::GetWindowThreadProcessId($h, [ref]$procId)
    $name = (Get-Process -Id $procId -ErrorAction SilentlyContinue).ProcessName
    $line = ConvertTo-Json -Compress @{ app = $name; title = $sb.ToString() }
    if ($line -ne $last) { [Console]::Out.WriteLine($line); $last = $line }
  }
  Start-Sleep -Milliseconds 1500
}
`;

/** Starts the foreground watcher. Returns { stop } and calls onLine with each parsed {app,title}. */
function spawnForegroundProbe(onWindow, { log } = {}) {
  if (process.platform !== "win32") return { stop() {} };
  const child = spawn(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", FOREGROUND_SCRIPT],
    { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }
  );
  let buffer = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;
      try {
        const parsed = JSON.parse(line);
        onWindow({ app: String(parsed.app || ""), title: String(parsed.title || "") });
      } catch {
        // A partial or garbled line is skipped; the next change replaces it.
      }
    }
  });
  child.on("error", (error) => log?.warn?.("work timeline probe failed", error));
  return {
    stop() {
      try {
        child.kill();
      } catch {
        // Already gone.
      }
    },
  };
}

const MIN_DWELL_MS = 2_000;

/**
 * Records which app the person is working in, and for how long.
 *
 * A window is only ever recorded if capture was allowed when it came into
 * focus AND is still allowed when it leaves, so pausing or turning capture off
 * mid-way drops the current stretch instead of saving it. Titles are masked
 * before they are stored, and nothing is recorded when settings are unknown.
 */
function createWorkTimeline({ store, probe = spawnForegroundProbe, now = () => new Date(), log } = {}) {
  let settings = null; // { business, person }, pushed in from the signed-in session
  let handle = null;
  let current = null; // { app, title, startedAt, allowed }

  function allowedFor(app) {
    if (!settings) return false;
    return evaluateCapture({ business: settings.business, person: settings.person, appName: app, now: now() }).capture;
  }

  function finish() {
    if (!current) return;
    const ended = current;
    current = null;
    if (!ended.allowed || !allowedFor(ended.app)) return;
    const durationMs = now().getTime() - ended.startedAt.getTime();
    if (durationMs < MIN_DWELL_MS) return;
    try {
      store.append({
        kind: "app_focus",
        app: normalizeAppName(ended.app),
        title: sanitizeWindowTitle(ended.title),
        capturedAt: ended.startedAt.toISOString(),
        durationMs,
      });
    } catch (error) {
      log?.warn?.("work timeline could not save an event", error);
    }
  }

  function onWindow({ app, title }) {
    finish();
    current = { app, title, startedAt: now(), allowed: allowedFor(app) };
  }

  return {
    /** Starts watching only while capture could apply; harmless to call twice. */
    start() {
      if (handle) return;
      handle = probe(onWindow, { log });
    },

    stop() {
      finish();
      handle?.stop?.();
      handle = null;
    },

    /** Called whenever the server settings change. Drops the current stretch if capture is no longer allowed. */
    setSettings(next) {
      settings = next && next.business && next.person ? next : null;
      // A stretch that began before consent is never recorded retroactively, so
      // `allowed` is only ever decided when a window comes into focus.
      if (current && !allowedFor(current.app)) current = null;
      if (!settings || !settings.business.enabled) {
        store.clear?.();
        // Nothing can be captured, so stop polling the foreground window altogether.
        handle?.stop?.();
        handle = null;
      } else if (!handle) {
        handle = probe(onWindow, { log });
      }
    },

    status() {
      return {
        running: Boolean(handle),
        capturing: Boolean(current && current.allowed),
        configured: Boolean(settings),
      };
    },
  };
}

module.exports = { MIN_DWELL_MS, createWorkTimeline, spawnForegroundProbe };
