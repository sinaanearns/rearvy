"use strict";

/**
 * Runs API Anything (third_party/api-anything) on this computer for web API
 * jobs the hosted tools queue: calls that need a real browser, scouting and
 * teaching a site, verifying it, and signing in through a visible window.
 *
 * The renderer claims each job from the hosted queue (it holds the user's
 * sign-in) and hands it here. Every run is a short-lived child process of
 * Electron in Node mode, with its own state directory per Rearvy account
 * under userData, so two accounts on one computer never share cookies. The
 * CLI never gets `--write`/`--allow-writes`: only read operations are learned
 * or run.
 */

const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const SITE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const OP = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const ARG_NAME = /^[A-Za-z0-9_]{1,64}$/;
const CAPTURE_ID = /^[a-z0-9]{4,40}$/;

/** Slightly under the hosted tool's wait for each kind, so a result can still arrive. */
const TIMEOUT_MS = { call: 70_000, scout: 115_000, teach: 175_000, verify: 235_000, login: 265_000 };
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;

const PASSED_ENV = [
  "PATH", "Path", "SystemRoot", "SYSTEMROOT", "windir", "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE",
  "LOCALAPPDATA", "APPDATA", "ProgramFiles", "PROGRAMFILES", "ProgramFiles(x86)", "ProgramW6432",
  "LANG", "TZ", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "NODE_EXTRA_CA_CERTS",
  // Chrome is found through these on Linux desktops.
  "DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR",
];

class WebApiJobError extends Error {}

function requireString(value, pattern, label) {
  if (typeof value !== "string" || !pattern.test(value)) throw new WebApiJobError(`Invalid ${label}.`);
  return value;
}

function requireHttpsUrl(value, label) {
  if (typeof value !== "string" || value.length > 2_000) throw new WebApiJobError(`Invalid ${label}.`);
  let url;
  try {
    url = new URL(value.replace(/\{[A-Za-z0-9_]+\}/g, "x"));
  } catch {
    throw new WebApiJobError(`Invalid ${label}.`);
  }
  if (url.protocol !== "https:") throw new WebApiJobError(`${label} must be https.`);
  return value;
}

function exampleFlags(flag, values) {
  if (values === undefined) return [];
  if (!values || typeof values !== "object" || Array.isArray(values)) throw new WebApiJobError(`Invalid ${flag}.`);
  return Object.entries(values).map(([name, value]) => {
    requireString(name, ARG_NAME, `${flag} name`);
    if (typeof value !== "string" || value.length > 500) throw new WebApiJobError(`Invalid ${flag} value.`);
    return `--${flag}=${name}=${value}`;
  });
}

function stepsFlag(steps) {
  if (steps === undefined) return [];
  if (!Array.isArray(steps) || steps.length > 20) throw new WebApiJobError("Invalid steps.");
  return [`--steps=${JSON.stringify(steps)}`];
}

/**
 * The CLI arguments for one job. Every option is passed as `--name=value`, so
 * no value can ever be read as another flag, and no shell is involved.
 */
function buildCliArgs(kind, input) {
  if (!input || typeof input !== "object") throw new WebApiJobError("Missing job input.");
  switch (kind) {
    case "call": {
      const args = input.args && typeof input.args === "object" && !Array.isArray(input.args) ? input.args : {};
      return ["call", requireString(input.site, SITE, "site"), requireString(input.op, OP, "operation"), `--json=${JSON.stringify(args)}`];
    }
    case "scout":
      return [
        "capture",
        requireHttpsUrl(input.url, "url"),
        "--outline",
        ...exampleFlags("example", input.examples),
        ...(input.softFrom ? [`--soft-from=${requireHttpsUrl(input.softFrom, "softFrom")}`] : []),
        ...stepsFlag(input.steps),
      ];
    case "teach": {
      const args = [
        "add",
        requireString(input.site, SITE, "site"),
        requireString(input.op, OP, "operation"),
        `--trigger=${requireHttpsUrl(input.trigger, "trigger")}`,
        ...exampleFlags("example", input.example),
        ...exampleFlags("example2", input.example2),
      ];
      if (input.match) {
        for (const key of ["method", "host", "path", "operationName"]) {
          const value = input.match[key];
          if (value === undefined) continue;
          if (typeof value !== "string" || value.length > 500) throw new WebApiJobError("Invalid match.");
          args.push(`--match=${key}=${value}`);
        }
      }
      for (const [key, flag] of [["extract", "extract"], ["embedded", "embedded"], ["description", "description"]]) {
        if (input[key] === undefined) continue;
        if (typeof input[key] !== "string" || input[key].length > 1_000) throw new WebApiJobError(`Invalid ${key}.`);
        args.push(`--${flag}=${input[key]}`);
      }
      if (input.pick !== undefined) {
        if (!Array.isArray(input.pick) || input.pick.some((field) => typeof field !== "string")) throw new WebApiJobError("Invalid pick.");
        args.push(`--pick=${input.pick.join(",")}`);
      }
      if (input.html !== undefined) args.push(`--html=${JSON.stringify(input.html)}`);
      if (input.softFrom) args.push(`--soft-from=${requireHttpsUrl(input.softFrom, "softFrom")}`);
      args.push(...stepsFlag(input.steps));
      if (input.fromCapture) args.push(`--from=${requireString(input.fromCapture, CAPTURE_ID, "fromCapture")}`);
      if (input.fromCapture2) args.push(`--from2=${requireString(input.fromCapture2, CAPTURE_ID, "fromCapture2")}`);
      if (input.pickRequest !== undefined) {
        if (!Number.isInteger(input.pickRequest) || input.pickRequest < 0) throw new WebApiJobError("Invalid pickRequest.");
        args.push(`--pick-request=${input.pickRequest}`);
      }
      return args;
    }
    case "verify":
      return ["verify", requireString(input.site, SITE, "site")];
    case "login":
      // A visible window: the person signs in and closes it. Never a cookie import from their browser.
      return ["login", requireString(input.site, SITE, "site"), "--window"];
    default:
      throw new WebApiJobError("Unknown web API job.");
  }
}

/** The installed CLI, outside app.asar when the build unpacked it. */
function resolveCliPath(resolve = require.resolve) {
  const entry = resolve("api-anything");
  const cli = path.join(path.dirname(entry), "cli.js");
  const unpacked = cli.replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`);
  return fs.existsSync(unpacked) ? unpacked : cli;
}

/** One state directory per Rearvy account, never the user's own ~/.api-anything. */
function homeFor(userDataDir, userId) {
  if (typeof userId !== "string" || !userId || userId.length > 128) throw new WebApiJobError("Sign in to use web APIs.");
  const id = crypto.createHash("sha256").update(userId).digest("hex").slice(0, 32);
  return path.join(userDataDir, "api-anything", id);
}

function newestLearnedAt(spec) {
  let newest = 0;
  for (const operation of Array.isArray(spec?.operations) ? spec.operations : []) {
    const at = Date.parse(operation?.learnedAt ?? "");
    if (Number.isFinite(at) && at > newest) newest = at;
  }
  return newest;
}

function readJsonFile(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function writePrivate(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, text, { mode: 0o600 });
}

/**
 * Brings the hosted copy of a site's spec and session into this computer's
 * state when it is newer, so a repair or sign-in done in the cloud or on
 * another computer is used here too.
 */
function syncDown(home, sync) {
  if (!sync || typeof sync.site !== "string" || !SITE.test(sync.site)) return;
  const specFile = path.join(home, "sites", `${sync.site}.json`);
  const sessionFile = path.join(home, "sessions", `${sync.site}.json`);
  if (sync.spec && typeof sync.spec === "object" && sync.spec.name === sync.site) {
    const local = readJsonFile(specFile);
    if (!local || newestLearnedAt(sync.spec) > newestLearnedAt(local)) {
      writePrivate(specFile, `${JSON.stringify(sync.spec, null, 2)}\n`);
    }
  }
  if (typeof sync.sessionText === "string" && sync.sessionText) {
    let cloud;
    try {
      cloud = JSON.parse(sync.sessionText);
    } catch {
      return;
    }
    const local = readJsonFile(sessionFile);
    const cloudAt = Date.parse(cloud?.updatedAt ?? "") || 0;
    const localAt = Date.parse(local?.updatedAt ?? "") || 0;
    if (!local || cloudAt > localAt) writePrivate(sessionFile, sync.sessionText);
  }
}

/** Deletes this computer's learned spec and cookie jar for a site. */
function forgetLocal(home, site) {
  if (typeof site !== "string" || !SITE.test(site)) return;
  fs.rmSync(path.join(home, "sites", `${site}.json`), { force: true });
  fs.rmSync(path.join(home, "sessions", `${site}.json`), { force: true });
}

/** What this computer now holds for the site, to save on the hosted side. */
function syncUp(home, site) {
  if (typeof site !== "string" || !SITE.test(site)) return null;
  const spec = readJsonFile(path.join(home, "sites", `${site}.json`));
  let sessionText = null;
  try {
    sessionText = fs.readFileSync(path.join(home, "sessions", `${site}.json`), "utf8");
  } catch {
    sessionText = null;
  }
  return { site, spec: spec && spec.name === site ? spec : null, sessionText };
}

function lastJsonLine(stdout) {
  const lines = stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (!lines[index].startsWith("{")) continue;
    try {
      const value = JSON.parse(lines[index]);
      if (value && typeof value === "object" && !Array.isArray(value)) return value;
    } catch {
      // Keep looking.
    }
  }
  return null;
}

function childEnv(home, base = process.env) {
  const env = {};
  for (const key of PASSED_ENV) {
    if (base[key] !== undefined) env[key] = base[key];
  }
  env.ELECTRON_RUN_AS_NODE = "1";
  env.API_ANYTHING_HOME = home;
  return env;
}

function runCli({ execPath, cliPath, args, home, timeoutMs, spawnImpl = spawn }) {
  return new Promise((resolve, reject) => {
    const child = spawnImpl(execPath, [cliPath, ...args], {
      env: childEnv(home),
      shell: false,
      windowsHide: true,
      // No stdin: a sign-in window then ends only when the person closes it.
      stdio: ["ignore", "pipe", "pipe"],
    });
    const out = [];
    const err = [];
    let size = 0;
    let timedOut = false;
    let overflow = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    const collect = (sink) => (chunk) => {
      size += chunk.length;
      if (size > MAX_OUTPUT_BYTES) {
        if (!overflow) {
          overflow = true;
          child.kill();
        }
        return;
      }
      sink.push(chunk);
    };
    child.stdout.on("data", collect(out));
    child.stderr.on("data", collect(err));
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8"), timedOut, overflow });
    });
  });
}

/**
 * Runs one claimed job. Resolves to `{ ok, result?, error?, sync? }` for the
 * renderer to post back; never throws for a job's own failure.
 */
async function runWebApiJob({ userId, job }, { userDataDir, execPath = process.execPath, cliPath, spawnImpl } = {}) {
  try {
    const kind = job?.kind;
    if (!Object.prototype.hasOwnProperty.call(TIMEOUT_MS, kind)) throw new WebApiJobError("Unknown web API job.");
    const args = buildCliArgs(kind, job.input);
    const home = homeFor(userDataDir, userId);
    fs.mkdirSync(home, { recursive: true, mode: 0o700 });
    const resolvedCli = cliPath ?? resolveCliPath();
    if (job.sync?.forget && typeof job.sync.site === "string" && SITE.test(job.sync.site)) {
      // The owner removed this site in Rearvy: sign out of it here and delete the local copy first.
      await runCli({ execPath, cliPath: resolvedCli, args: ["logout", job.sync.site], home, timeoutMs: 30_000, spawnImpl });
      forgetLocal(home, job.sync.site);
    }
    syncDown(home, job.sync);

    const run = await runCli({
      execPath,
      cliPath: resolvedCli,
      args,
      home,
      timeoutMs: TIMEOUT_MS[kind],
      spawnImpl,
    });
    const result = lastJsonLine(run.stdout);
    if (!result) {
      const detail = run.timedOut
        ? "it took too long"
        : run.overflow
          ? "its output was too large"
          : run.stderr.trim().split(/\r?\n/).pop() || `exit code ${run.code}`;
      return { ok: false, error: `API Anything could not run (${detail}).` };
    }
    return { ok: true, result, sync: syncUp(home, job.input?.site) };
  } catch (error) {
    return { ok: false, error: error instanceof WebApiJobError ? error.message : `API Anything could not start: ${error?.message || error}` };
  }
}

function setupWebApiIPC(ipcMain, { isTrustedSender, getUserDataDir, log } = {}) {
  if (!ipcMain || typeof ipcMain.handle !== "function") throw new TypeError("ipcMain.handle is required for web API IPC.");
  ipcMain.handle("desktop:web-apis:run", async (event, request) => {
    if (typeof isTrustedSender === "function" && !isTrustedSender(event)) {
      throw new Error("Web API request rejected from an untrusted renderer.");
    }
    const outcome = await runWebApiJob(request ?? {}, { userDataDir: getUserDataDir() });
    if (!outcome.ok) log?.warn?.("[WebApis] Job failed:", outcome.error);
    return outcome;
  });
}

module.exports = {
  WebApiJobError,
  buildCliArgs,
  childEnv,
  forgetLocal,
  homeFor,
  lastJsonLine,
  resolveCliPath,
  runWebApiJob,
  setupWebApiIPC,
  syncDown,
  syncUp,
};
