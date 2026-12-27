"use strict";

const { spawn } = require("node:child_process");
const path = require("node:path");
const readline = require("node:readline");

const navigation = new Set("home back next previous search settings help details view clock alarm alarms timer stopwatch display sound battery library downloads history calendar today overview dashboard".split(" "));
const help = "Try screen task wait for Ready in Notes then click Home in Calendar. Use exact open window titles or process names.";

function parseTask(input) {
  if (typeof input !== "string" || input.length > 900) return null;
  const text = input.toLowerCase().trim().replace(/[.!]+$/, "").replace(/\s+/g, " ").replace(/^please /, "");
  if (text === "stop screen task" || text === "stop watching screen") return "stop";
  if (text === "screen task status") return "status";
  if (!/^screen task,? /.test(text)) return null;
  const parts = text.replace(/^screen task,? /, "").split(/,? then /);
  if (parts.length > 6) return null;
  const steps = [];
  for (const part of parts) {
    let app, op, label = "";
    if (parts.length === 1 && part.startsWith("watch ")) {
      op = "watch";
      app = part.slice(6);
    } else {
      const match = /^(wait for|click|tap) (.{1,80}) in (.+)$/.exec(part);
      if (!match) return null;
      [, op, label, app] = match;
      op = op === "wait for" ? "wait" : "click";
      if (op === "click" && !navigation.has(label)) return null;
    }
    if (!/^[\p{L}\p{N}][\p{L}\p{N} ._+-]{0,63}$/u.test(app) || app.includes(" and ")) return null;
    steps.push({ app, op, label });
  }
  return steps;
}

class ScreenTask {
  constructor() {
    this.status = "No screen task.";
  }

  stop(message = "Screen task stopped.") {
    if (this.child) {
      const child = this.child;
      this.child = null;
      clearTimeout(this.timer);
      child.kill();
      this.status = message;
    }
    return this.status;
  }

  handle(input, owner) {
    const plan = parseTask(input);
    if (!plan || typeof owner !== "string" || !owner) return help;
    if (plan === "stop") return this.stop();
    if (plan === "status") return owner === this.owner ? this.status : "No screen task.";
    if (this.child) return "Stop the current screen task first.";
    if (process.platform !== "win32") return "Background screen tasks require Windows.";
    const script = path.join(__dirname.replace(/app\.asar([\\/])/, "app.asar.unpacked$1"), "screen-task.ps1");
    const child = spawn(path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
      ["-NoProfile", "-NonInteractive", "-File", script], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
    this.child = child;
    this.owner = owner;
    this.status = "Screen task started. Say stop screen task to cancel.";
    this.timer = setTimeout(() => this.stop(plan[0].op === "watch"
      ? "Watch ended. " + this.status : "Screen task timed out."), 90_000);
    const failed = () => {
      if (this.child === child) this.stop("Screen task stopped. Check that the window and control are unique and accessible.");
    };
    child.on("error", failed);
    child.stdin.on("error", failed);
    child.on("close", failed);
    readline.createInterface({ input: child.stdout }).on("line", (line) => {
      if (this.child !== child) return;
      try {
        const { step, count, changes, done, state } = JSON.parse(line);
        if (done) return this.stop("Screen task completed " + plan.length + " steps.");
        if (!plan[step] || !Number.isInteger(count) || !Number.isInteger(changes)) return failed();
        this.status = "Step " + (step + 1) + " of " + plan.length + ". " +
          (count < 0 ? "Waiting for " + plan[step].app + "." :
            "Watching " + plan[step].app + ". " + count + " labels, " + changes + " changes.") +
          (["error", "failed", "offline", "loading", "ready", "completed", "done"].includes(state)
            ? " Detected “" + state + "”." : "");
      } catch { failed(); }
    });
    child.stdin.end(JSON.stringify(plan) + "\n");
    return this.status;
  }
}

module.exports = { ScreenTask, parseTask };
