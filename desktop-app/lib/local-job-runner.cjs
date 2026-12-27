"use strict";

/**
 * Runs the jobs Rearvy queues for this paired PC (Firestore `work_local_jobs`):
 * terminal processes started from Work, one-shot commands and file reads from
 * missions, approval-gated desktop workflows, and health checks.
 *
 * The renderer holds the user's sign-in, so it registers this install as a
 * paired device, claims jobs from the hosted queue and hands each one here.
 * This module only runs a job and returns its terminal outcome; it never talks
 * to the network. File reads go through the WorkflowExecutor, so they stay
 * inside the folder the user approved, and desktop workflows keep their
 * on-screen approval.
 */

const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { hasDangerousActionText, killChildProcessTree } = require("./workflow-executor.cjs");

const IDENTITY_FILE = "local-job-runner.json";
const INSTALL_ID = /^[a-f0-9-]{16,64}$/i;
const CAPABILITIES = Object.freeze(["terminal", "files.read", "workflows", "healthcheck", "browser.open"]);

/** The server keeps the last 200 lines of a process; each line is bounded too. */
const MAX_OUTPUT_LINES = 200;
const MAX_LINE_CHARS = 2_000;
const MAX_BUFFER_CHARS = 512 * 1024;
const MAX_FILE_CHARS = 200_000;
/** A mission's one-shot command; long-running work belongs in a Work process. */
const ONE_SHOT_TIMEOUT_MS = 120_000;
/** How long a mission workflow may wait for approval and run before it is reported failed. */
const WORKFLOW_TIMEOUT_MS = 30 * 60_000;
const WORKFLOW_POLL_MS = 1_000;
const WORKFLOW_DONE = new Set(["completed", "failed", "stopped", "rejected", "cancelled", "canceled"]);
/** Masked mission payloads carry this in place of a secret; running the altered text would be wrong. */
const REDACTED = /\[redacted\]/i;

class LocalJobError extends Error {}

function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** A stable id for this install, kept under userData so a reinstall pairs as a new device. */
function loadInstallId(userDataDir) {
  const file = path.join(userDataDir, IDENTITY_FILE);
  try {
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    if (typeof saved?.installId === "string" && INSTALL_ID.test(saved.installId)) return saved.installId;
  } catch {
    // First run, or an unreadable file: mint a new id below.
  }
  const installId = crypto.randomUUID();
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ installId }), "utf8");
  return installId;
}

function describeDevice(userDataDir) {
  return {
    installId: loadInstallId(userDataDir),
    deviceName: (os.hostname() || "Rearvy Desktop").slice(0, 120),
    platform: process.platform,
    capabilities: [...CAPABILITIES],
  };
}

function toLines(text) {
  return String(text || "")
    .split(/\r?\n/)
    .map((line) => line.slice(0, MAX_LINE_CHARS))
    .filter((line, index, all) => line.length > 0 || index < all.length - 1)
    .slice(-MAX_OUTPUT_LINES);
}

function appendBounded(current, chunk) {
  const next = current + chunk;
  return next.length > MAX_BUFFER_CHARS ? next.slice(next.length - MAX_BUFFER_CHARS) : next;
}

function requireText(value, label, maxLength) {
  if (typeof value !== "string" || !value.trim()) throw new LocalJobError(`${label} is required.`);
  if (value.length > maxLength) throw new LocalJobError(`${label} is too long.`);
  if (REDACTED.test(value)) {
    throw new LocalJobError(`${label} arrived with a secret masked out, so it was not run as given.`);
  }
  return value;
}

function requireSafeCommand(value) {
  const command = requireText(value, "Command", 8_000);
  if (hasDangerousActionText({ command }, "shellCommand")) {
    throw new LocalJobError("This command looks destructive and was blocked on this PC.");
  }
  return command;
}

function resolveCwd(value) {
  if (value === undefined || value === null || value === "") return os.homedir();
  const cwd = path.resolve(requireText(value, "Working folder", 1_000));
  let stats;
  try {
    stats = fs.statSync(cwd);
  } catch {
    throw new LocalJobError(`The working folder does not exist on this PC: ${cwd}`);
  }
  if (!stats.isDirectory()) throw new LocalJobError(`The working folder is not a folder: ${cwd}`);
  return cwd;
}

function spawnShell(command, cwd) {
  const isWindows = process.platform === "win32";
  return spawn(
    isWindows ? "powershell.exe" : "/bin/sh",
    isWindows ? ["-NoProfile", "-NonInteractive", "-Command", command] : ["-lc", command],
    {
      cwd,
      env: { ...process.env, FORCE_COLOR: "0" },
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    }
  );
}

function completed(result) {
  return { status: "completed", result, error: null };
}

function failed(error, result = null) {
  return { status: "failed", result, error: String(error || "The job failed on this PC.").slice(0, 2_000) };
}

function firstHttpUrl(text) {
  const match = String(text || "").match(/https?:\/\/[^\s"'<>)]+/i);
  if (!match) return null;
  try {
    const url = new URL(match[0]);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

class LocalJobRunner {
  /**
   * @param {{ getExecutor?: () => any, openExternal?: (url: string) => Promise<void>, now?: () => number }} options
   */
  constructor({ getExecutor, openExternal, now } = {}) {
    this.getExecutor = typeof getExecutor === "function" ? getExecutor : () => null;
    this.openExternal = typeof openExternal === "function" ? openExternal : null;
    this.now = typeof now === "function" ? now : Date.now;
    /** Work processes keyed by the id of the job that started them (the server's local_job_id). */
    this.processes = new Map();
  }

  /** Runs one claimed job to a terminal outcome. Never throws. */
  async run(job) {
    try {
      if (!isRecord(job) || typeof job.id !== "string" || !job.id) throw new LocalJobError("Invalid job.");
      const payload = isRecord(job.payload) ? job.payload : {};
      switch (job.job_type) {
        case "healthcheck":
          return completed(this.health());
        case "terminal":
          return await this.runTerminal(job.id, payload);
        case "desktop_workflow":
          return await this.runDesktopTool(job.id, payload);
        case "browser_session":
          return await this.openBrowserTask(payload);
        default:
          throw new LocalJobError(`This PC does not run "${String(job.job_type)}" jobs.`);
      }
    } catch (error) {
      return failed(error instanceof Error ? error.message : String(error));
    }
  }

  health() {
    return {
      platform: process.platform,
      hostname: os.hostname(),
      uptimeSeconds: Math.round(os.uptime()),
      freeMemoryBytes: os.freemem(),
      runningProcesses: this.processes.size,
      capabilities: [...CAPABILITIES],
    };
  }

  async runTerminal(jobId, payload) {
    // Work processes say what to do; mission commands name the tool instead.
    if (payload.action === "start") return this.startProcess(jobId, payload);
    if (payload.action === "input") return this.writeInput(payload);
    if (payload.action === "stop") return this.stopProcess(payload);
    if (payload.tool_name === "runTerminalCommand") {
      const parameters = isRecord(payload.parameters) ? payload.parameters : {};
      return this.runOnce(requireSafeCommand(parameters.command), resolveCwd(parameters.cwd));
    }
    throw new LocalJobError("Unknown terminal job.");
  }

  /** Runs until the process exits or a stop job ends it; output is reported once, at the end. */
  startProcess(jobId, payload) {
    const command = requireSafeCommand(payload.command);
    const cwd = resolveCwd(payload.cwd);
    return new Promise((resolve) => {
      const entry = { child: spawnShell(command, cwd), stdout: "", stderr: "", stopped: false };
      this.processes.set(jobId, entry);
      entry.child.stdout.on("data", (chunk) => {
        entry.stdout = appendBounded(entry.stdout, chunk.toString());
      });
      entry.child.stderr.on("data", (chunk) => {
        entry.stderr = appendBounded(entry.stderr, chunk.toString());
      });
      // A process that closed its stdin must not crash the runner on a later write.
      entry.child.stdin.on("error", () => undefined);
      let settled = false;
      const settle = (outcome) => {
        if (settled) return;
        settled = true;
        this.processes.delete(jobId);
        resolve(outcome);
      };
      entry.child.once("error", (error) => settle(failed(error.message, { stdout: [], stderr: toLines(entry.stderr), exitCode: null })));
      entry.child.once("close", (code) => {
        const result = { stdout: toLines(entry.stdout), stderr: toLines(entry.stderr), exitCode: typeof code === "number" ? code : null };
        if (entry.stopped) return settle({ status: "canceled", result, error: null });
        if (code !== 0) return settle(failed(`The command exited with code ${code ?? "unknown"}.`, result));
        settle(completed(result));
      });
    });
  }

  writeInput(payload) {
    const entry = this.processes.get(String(payload.localJobId || ""));
    if (!entry) throw new LocalJobError("That process is no longer running on this PC.");
    const text = requireText(payload.text, "Input", 4_000);
    entry.child.stdin.write(text.endsWith("\n") ? text : `${text}\n`);
    return completed({ written: text.length });
  }

  stopProcess(payload) {
    const entry = this.processes.get(String(payload.localJobId || ""));
    // Already gone is the outcome a stop asks for.
    if (!entry) return completed({ stopped: false, reason: "The process had already exited." });
    entry.stopped = true;
    killChildProcessTree(entry.child);
    return completed({ stopped: true });
  }

  runOnce(command, cwd) {
    return new Promise((resolve) => {
      const child = spawnShell(command, cwd);
      child.stdin.end();
      let stdout = "";
      let stderr = "";
      let settled = false;
      const settle = (outcome) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(outcome);
      };
      const timer = setTimeout(() => {
        killChildProcessTree(child);
        settle(failed(`The command did not finish within ${ONE_SHOT_TIMEOUT_MS / 1000} seconds.`, {
          stdout: toLines(stdout), stderr: toLines(stderr), exitCode: null,
        }));
      }, ONE_SHOT_TIMEOUT_MS);
      child.stdout.on("data", (chunk) => {
        stdout = appendBounded(stdout, chunk.toString());
      });
      child.stderr.on("data", (chunk) => {
        stderr = appendBounded(stderr, chunk.toString());
      });
      child.once("error", (error) => settle(failed(error.message)));
      child.once("close", (code) => {
        const result = { stdout: toLines(stdout), stderr: toLines(stderr), exitCode: typeof code === "number" ? code : null };
        settle(code === 0 ? completed(result) : failed(`The command exited with code ${code ?? "unknown"}.`, result));
      });
    });
  }

  requireExecutor() {
    const executor = this.getExecutor();
    if (!executor) throw new LocalJobError("Desktop automation is not ready on this PC yet.");
    return executor;
  }

  async runDesktopTool(jobId, payload) {
    const parameters = isRecord(payload.parameters) ? payload.parameters : {};
    switch (payload.tool_name) {
      case "listDirectory": {
        const target = parameters.path === undefined ? os.homedir() : requireText(parameters.path, "Folder", 1_000);
        return completed({ contents: await this.requireExecutor().listDirectory({ path: target, maxEntries: parameters.maxEntries }) });
      }
      case "readFile": {
        const filePath = requireText(parameters.filePath ?? parameters.path, "File path", 1_000);
        let content = await this.requireExecutor().readFile({ filePath });
        const lines = isRecord(parameters.lines) ? parameters.lines : null;
        if (lines) {
          const all = content.split(/\r?\n/);
          const start = Math.max(1, Number(lines.start) || 1);
          const end = Math.max(start, Number(lines.end) || all.length);
          content = all.slice(start - 1, end).join("\n");
        }
        return completed({ filePath, content: content.slice(0, MAX_FILE_CHARS), truncated: content.length > MAX_FILE_CHARS });
      }
      case "writeFile":
      case "appendFile":
        // Mission payloads are masked and whitespace-collapsed on the way out,
        // so writing them would save altered content. Refuse instead.
        throw new LocalJobError("File writes are not run from queued jobs: their content arrives masked.");
      case "executeWorkflow":
        return this.runWorkflow(jobId, parameters);
      case "getWorkflowStatus": {
        const executor = this.requireExecutor();
        const workflowId = typeof parameters.workflowId === "string" ? parameters.workflowId : "";
        const history = workflowId ? executor.getHistory(workflowId) : [];
        const current = executor.getState();
        const match = history[0] ?? (current && (!workflowId || current.workflowId === workflowId) ? current : null);
        return completed({ workflow: match ?? null });
      }
      default:
        throw new LocalJobError(`This PC does not run "${String(payload.tool_name)}" jobs.`);
    }
  }

  /**
   * Starts a fully specified workflow on the executor, which keeps its own
   * on-screen approval for anything that controls the OS, then waits for it to
   * finish. A template id alone cannot be expanded here: templates live with
   * the hosted tools.
   */
  async runWorkflow(jobId, parameters) {
    const workflow = isRecord(parameters.workflow) ? parameters.workflow : null;
    if (!workflow || !Array.isArray(workflow.steps)) {
      throw new LocalJobError("This workflow job has no steps to run. Prepare the workflow in chat on the desktop app.");
    }
    const executor = this.requireExecutor();
    const workflowId = `job_${jobId}`;
    const started = await executor.startWorkflow({ ...workflow, id: workflowId, source: "chat-tool" });
    if (!started?.success) throw new LocalJobError(started?.error || "The workflow could not start on this PC.");

    const deadline = this.now() + WORKFLOW_TIMEOUT_MS;
    while (this.now() < deadline) {
      const archived = executor.getHistory(workflowId)[0];
      const state = archived ?? executor.getState();
      const finished = archived && WORKFLOW_DONE.has(archived.state);
      if (finished || (state?.workflowId === workflowId && WORKFLOW_DONE.has(state.state))) {
        const summary = { workflowId, state: state.state, error: state.error ?? null, completedSteps: state.completedSteps ?? null };
        return state.state === "completed" ? completed(summary) : failed(state.error || `The workflow ended as ${state.state}.`, summary);
      }
      await new Promise((resolve) => setTimeout(resolve, WORKFLOW_POLL_MS));
    }
    executor.stop?.("The queued workflow timed out.");
    throw new LocalJobError("The workflow did not finish within 30 minutes.");
  }

  /** A browser task the cloud could not run: open its page here, where the owner is signed in. */
  async openBrowserTask(payload) {
    const url = firstHttpUrl(payload.task);
    if (!url) throw new LocalJobError("The browser task names no web address to open on this PC.");
    if (!this.openExternal) throw new LocalJobError("Opening pages is not available on this PC.");
    await this.openExternal(url);
    return completed({ opened: url, summary: `Opened ${url} in the default browser. The rest of the task was not automated.` });
  }

  /** Ends every process this runner started; called when the app quits. */
  stopAll() {
    for (const entry of this.processes.values()) {
      entry.stopped = true;
      killChildProcessTree(entry.child);
    }
  }
}

function setupLocalJobIPC(ipcMain, { isTrustedSender, getUserDataDir, runner, log } = {}) {
  if (!ipcMain || typeof ipcMain.handle !== "function") throw new TypeError("ipcMain.handle is required for local job IPC.");
  if (!runner) throw new TypeError("A LocalJobRunner is required.");
  const guard = (event) => {
    if (typeof isTrustedSender === "function" && !isTrustedSender(event)) {
      throw new Error("Local job request rejected from an untrusted renderer.");
    }
  };
  ipcMain.handle("desktop:local-jobs:identity", async (event) => {
    guard(event);
    return describeDevice(getUserDataDir());
  });
  ipcMain.handle("desktop:local-jobs:run", async (event, job) => {
    guard(event);
    const outcome = await runner.run(job);
    if (outcome.status === "failed") log?.warn?.("[LocalJobs] Job failed:", outcome.error);
    return outcome;
  });
}

module.exports = {
  CAPABILITIES,
  LocalJobError,
  LocalJobRunner,
  describeDevice,
  firstHttpUrl,
  loadInstallId,
  setupLocalJobIPC,
  toLines,
};
