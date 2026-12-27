"use strict";
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

function runtimePaths({ packaged = false, resourcesPath = process.resourcesPath } = {}) {
  const root = path.resolve(__dirname, "../..");
  const base = packaged ? path.join(resourcesPath, "agent-s-runtime") : path.join(root, "desktop-app/.generated/agent-s-runtime");
  return {
    python: path.join(base, "python/python.exe"), tesseract: path.join(base, "tesseract/tesseract.exe"),
    source: packaged ? path.join(resourcesPath, "agent-s-source.zip") : path.join(root, "third_party/agent-s"),
    manifest: packaged ? path.join(resourcesPath, "agent-s-source.json") : path.join(root, "third_party/agent-s-source.json"),
    host: packaged ? path.join(resourcesPath, "agent-s-adapter/host.py") : path.join(root, "desktop-app/agent-s/host.py"),
  };
}

class ComputerUseProcess {
  constructor(paths = runtimePaths()) { this.paths = paths; this.pending = new Map(); this.sequence = 0; this.child = null; }
  health() {
    const missing = Object.entries(this.paths).filter(([,p]) => !fs.existsSync(p)).map(([name]) => name);
    return { ready: missing.length === 0, ...(missing.length ? { error: `Agent S runtime is missing ${missing.join(", ")}. Run npm run agent-s:prepare.` } : {}) };
  }
  launch() {
    const health = this.health();
    if (!health.ready) throw new Error(health.error);
    const env = Object.fromEntries(["SYSTEMROOT", "WINDIR", "TEMP", "TMP", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "PATH"].filter(k => process.env[k]).map(k => [k, process.env[k]]));
    Object.assign(env, { PYTHONUTF8: "1", PYTHONUNBUFFERED: "1", PYTHONDONTWRITEBYTECODE: "1", PYTHONNOUSERSITE: "1" });
    this.child = spawn(this.paths.python, ["-s", this.paths.host], { windowsHide: true, shell: false, env, stdio: ["pipe", "pipe", "pipe"] });
    let buffer = "";
    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", chunk => {
      buffer += chunk;
      if (buffer.length > 2_000_000) { this.close(new Error("Agent S protocol output exceeded its limit.")); return; }
      let newline;
      while ((newline = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
        try {
          const reply = JSON.parse(line);
          const pending = this.pending.get(reply.id);
          if (!pending) continue;
          this.pending.delete(reply.id); clearTimeout(pending.timeout);
          if (reply.ok) pending.resolve(reply.result); else pending.reject(new Error(reply.error || "Agent S failed."));
        } catch { this.close(new Error("Agent S returned an invalid protocol message.")); return; }
      }
    });
    // Never persist upstream stderr: it can contain task text or model output.
    this.child.stderr.resume();
    this.child.stdin.on("error", () => this.close(new Error("Agent S input channel closed.")));
    this.child.on("error", () => this.close(new Error("Agent S could not start.")));
    this.child.on("exit", () => this.close(new Error("Agent S runtime exited.")));
  }
  request(op, input) {
    if (!this.child || this.child.killed) return Promise.reject(new Error("Agent S runtime is stopped."));
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => this.close(new Error("Agent S inference timed out.")), 110_000);
      this.pending.set(id, { resolve, reject, timeout });
      this.child.stdin.write(JSON.stringify({ ...input, id, op }) + "\n", error => { if (error) this.close(new Error("Agent S input channel closed.")); });
    });
  }
  close(error = new Error("Computer task stopped.")) {
    const child = this.child; this.child = null;
    for (const pending of this.pending.values()) { clearTimeout(pending.timeout); pending.reject(error); }
    this.pending.clear();
    if (child && !child.killed) child.kill();
  }
}

module.exports = { ComputerUseProcess, runtimePaths };
