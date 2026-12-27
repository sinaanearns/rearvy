"use strict";
const { spawn } = require("node:child_process");
const path = require("node:path");

function startTakeoverMonitor(hostPath, onTakeover, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-File", path.join(path.dirname(hostPath), "input-monitor.ps1")], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    let ready = false, stopped = false, buffer = "";
    const close = () => { stopped = true; clearTimeout(timer); signal?.removeEventListener("abort", abort); child.kill(); };
    const abort = () => { close(); reject(new Error("Computer task stopped.")); };
    const timer = setTimeout(() => { close(); reject(new Error("Input takeover monitoring did not start.")); }, 15_000);
    signal?.addEventListener("abort", abort, { once: true });
    child.stdout.on("data", chunk => {
      buffer += chunk.toString();
      if (buffer.length > 2000) { if (ready) onTakeover(); close(); reject(new Error("Invalid input monitor output.")); return; }
      let newline;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline).trim(); buffer = buffer.slice(newline + 1);
        if (line === "ready" && !ready) { ready = true; clearTimeout(timer); resolve(close); }
        else if (line === "takeover" && ready && !stopped) onTakeover();
      }
    });
    child.on("error", () => { close(); reject(new Error("Input monitoring is unavailable.")); });
    child.on("exit", () => {
      if (!stopped) { if (ready) onTakeover(); else reject(new Error("Input monitoring failed.")); }
      close();
    });
    if (signal?.aborted) abort();
  });
}
module.exports = { startTakeoverMonitor };
