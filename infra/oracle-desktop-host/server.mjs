// Rearvy desktop host: runs on one Linux machine (Oracle Cloud Always Free works) and gives every Rearvy client
// their own isolated desktop container. Rearvy calls this over HTTPS with a shared secret; nothing else may.
import { execFile } from "node:child_process";
import { timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";

import { FastShell, quoteArgv } from "./fastshell.mjs";
import { ActionError, isValidName, isWorkspacePath, planAction, planDom } from "./actions.mjs";
import { handleLiveUpgrade } from "./live.mjs";

const env = process.env;
const TOKEN = env.HOST_TOKEN ?? "";
const PORT = Number(env.PORT ?? 8787);
const BIND = env.BIND ?? "127.0.0.1";
const IMAGE = env.DESKTOP_IMAGE ?? "rearvy-desktop:latest";
const NETWORK = env.DESKTOP_NETWORK ?? "rearvy-desktops";
const MAX_RUNNING = Number(env.MAX_RUNNING ?? 6);
const MEMORY = env.CONTAINER_MEMORY ?? "1500m";
const CPUS = env.CONTAINER_CPUS ?? "1";
const IDLE_MS = Number(env.IDLE_MINUTES ?? 5) * 60_000;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_OUTPUT = 20_000;

if (TOKEN.length < 32) {
  console.error("HOST_TOKEN must be set to at least 32 characters.");
  process.exit(1);
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Runs docker with an argument array. Resolves with the result; never throws on a non-zero exit. */
function docker(args, { input, timeoutMs = 30_000, binary = false } = {}) {
  return new Promise((resolve) => {
    const child = execFile(
      "docker",
      args,
      { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024, encoding: binary ? "buffer" : "utf8" },
      (error, stdout, stderr) => {
        resolve({
          code: error ? (typeof error.code === "number" ? error.code : 1) : 0,
          stdout,
          stderr: String(stderr ?? ""),
          timedOut: Boolean(error?.killed),
        });
      },
    );
    if (input !== undefined) child.stdin.end(input);
  });
}

const lastUsed = new Map();
const touch = (name) => lastUsed.set(name, Date.now());
const locks = new Map();
/** One operation per container at a time, so two requests cannot both create it. */
function serialize(name, task) {
  const next = (locks.get(name) ?? Promise.resolve()).catch(() => undefined).then(task);
  locks.set(name, next);
  next.finally(() => locks.get(name) === next && locks.delete(name)).catch(() => undefined);
  return next;
}

/** One long-lived shell per running desktop; see fastshell.mjs. */
const shells = new Map();
function shellFor(name) {
  let shell = shells.get(name);
  if (!shell || !shell.alive) {
    shell?.close();
    shell = new FastShell(name);
    shells.set(name, shell);
  }
  return shell;
}
function closeShell(name) {
  shells.get(name)?.close();
  shells.delete(name);
}

async function state(name) {
  const result = await docker(["inspect", "--format", "{{.State.Status}}", name]);
  return result.code === 0 ? result.stdout.trim() : null;
}

async function runningNames() {
  const result = await docker(["ps", "--filter", "label=rearvy=desktop", "--format", "{{.Names}}"]);
  return result.stdout.split("\n").filter(Boolean);
}

async function waitForScreen(name) {
  for (let i = 0; i < 40; i += 1) {
    const probe = await docker(["exec", name, "xdpyinfo", "-display", ":99"], { timeoutMs: 5_000 });
    if (probe.code === 0) return true;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

async function ensureRunning(name) {
  if (shells.get(name)?.alive) {
    touch(name);
    return;
  }
  const current = await state(name);
  if (current === "running") {
    shellFor(name);
    touch(name);
    return;
  }
  if ((await runningNames()).length >= MAX_RUNNING) throw new HttpError(429, "All desktops on this machine are busy.");
  if (current === null) {
    const created = await docker([
      "create", "--name", name, "--hostname", "rearvy", "--label", "rearvy=desktop",
      "--network", NETWORK, "--memory", MEMORY, "--memory-swap", MEMORY, "--cpus", CPUS, "--pids-limit", "512",
      "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--shm-size", "512m",
      "--mount", `type=volume,source=${name}-work,target=/vercel/sandbox`,
      "--mount", `type=volume,source=${name}-home,target=/home/agent`,
      IMAGE,
    ]);
    if (created.code !== 0) throw new HttpError(500, `Could not create the desktop: ${created.stderr.slice(0, 300)}`);
  }
  const started = await docker(["start", name], { timeoutMs: 60_000 });
  if (started.code !== 0) throw new HttpError(500, `Could not start the desktop: ${started.stderr.slice(0, 300)}`);
  if (!(await waitForScreen(name))) throw new HttpError(500, "The desktop screen did not come up.");
  shellFor(name);
  touch(name);
}

/** A new window is not on the screen the moment its process starts; the screenshot that follows must not be of an empty desktop. */
async function settleAfterLaunch(name, renderMs) {
  const shell = shellFor(name);
  for (let i = 0; i < 24; i += 1) {
    const found = await shell.run("xdotool search --onlyvisible --name . | head -n 1", { timeoutMs: 5_000 });
    if (found.code === 0 && found.out.trim()) break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  await new Promise((resolve) => setTimeout(resolve, renderMs));
}

/** The AI may ask for a page before any browser is open (a fresh or restarted desktop): open one first. */
async function ensureBrowser(name) {
  const shell = shellFor(name);
  const up = async () => (await shell.run("curl -sf -m 2 http://127.0.0.1:9222/json/version >/dev/null", { timeoutMs: 6_000 })).code === 0;
  if (await up()) return;
  await shell.run("setsid nohup chromium about:blank >/dev/null 2>&1 &");
  for (let i = 0; i < 40; i += 1) {
    if (await up()) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new HttpError(502, "The browser did not start.");
}

async function act(name, action) {
  const plan = planAction(action);
  const shell = shellFor(name);
  for (const step of plan.steps) {
    if ("wait" in step) {
      await new Promise((resolve) => setTimeout(resolve, step.wait));
    } else if (step.detach) {
      const result = await shell.run(`setsid nohup ${quoteArgv(step.argv)} >/dev/null 2>&1 &`);
      if (result.code !== 0) throw new HttpError(422, `Could not start ${step.argv[0]}.`);
      await settleAfterLaunch(name, step.argv[0] === "chromium" ? 2_500 : 1_200);
    } else {
      const result = await shell.run(quoteArgv(step.argv), { timeoutMs: 20_000 });
      if (result.code !== 0) throw new HttpError(422, `The action failed: ${result.out.slice(0, 200)}`);
    }
  }
  touch(name);
}

function authorized(request) {
  const header = request.headers.authorization ?? "";
  const given = Buffer.from(header.startsWith("Bearer ") ? header.slice(7) : "");
  const wanted = Buffer.from(TOKEN);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

async function readBody(request, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, "Too large.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(request) {
  const raw = await readBody(request, 256 * 1024);
  try {
    return JSON.parse(raw.toString("utf8") || "{}");
  } catch {
    throw new HttpError(400, "Send JSON.");
  }
}

function send(response, status, body, type = "application/json") {
  response.writeHead(status, { "content-type": type, "cache-control": "no-store" });
  response.end(Buffer.isBuffer(body) || typeof body === "string" ? body : JSON.stringify(body));
}

const server = createServer(async (request, response) => {
  try {
    if (!authorized(request)) return send(response, 401, { error: "Unauthorized." });
    const url = new URL(request.url ?? "/", "http://host");
    if (url.pathname === "/health") {
      const running = await runningNames();
      return send(response, 200, { ok: true, running: running.length, max: MAX_RUNNING });
    }
    const match = url.pathname.match(/^\/v1\/computers\/([^/]+)(?:\/([a-z]+))?$/);
    if (!match) return send(response, 404, { error: "Not found." });
    const [, name, op = ""] = match;
    if (!isValidName(name)) return send(response, 400, { error: "Bad computer name." });
    const method = request.method ?? "GET";

    if (method === "DELETE" && op === "") {
      await serialize(name, async () => {
        closeShell(name);
        await docker(["rm", "-f", name]);
        await docker(["volume", "rm", "-f", `${name}-work`, `${name}-home`]);
        lastUsed.delete(name);
      });
      return send(response, 200, { ok: true });
    }
    if (method === "POST" && op === "start") {
      await serialize(name, () => ensureRunning(name));
      return send(response, 200, { status: "running" });
    }
    if (method === "POST" && op === "stop") {
      await serialize(name, async () => {
        closeShell(name);
        await docker(["stop", "-t", "3", name], { timeoutMs: 20_000 });
        lastUsed.delete(name);
      });
      return send(response, 200, { status: "stopped" });
    }
    // Everything below needs the desktop to be up already.
    if (!shells.get(name)?.alive) {
      if ((await state(name)) !== "running") return send(response, 409, { error: "The desktop is not running. Start it first." });
      shellFor(name);
    }

    if (method === "POST" && op === "act") {
      const body = await readJson(request);
      await act(name, body.action);
      return send(response, 200, { ok: true });
    }
    if (method === "POST" && op === "dom") {
      const body = await readJson(request);
      const clean = planDom(body.op);
      touch(name);
      await ensureBrowser(name);
      const result = await shellFor(name).run(`python3 /usr/local/bin/cdp.py ${quoteArgv([JSON.stringify(clean)])}`, { timeoutMs: 45_000 });
      let parsed;
      try {
        const lines = result.out.trim().split(/\r?\n/);
        parsed = JSON.parse(lines[lines.length - 1] ?? "");
      } catch {
        throw new HttpError(502, "The page did not answer. Open a page first.");
      }
      return parsed.ok ? send(response, 200, { page: parsed.page }) : send(response, 422, { error: parsed.error });
    }
    if (method === "GET" && op === "screenshot") {
      touch(name);
      const shot = await shellFor(name).run("import -window root png:- | base64 -w0", { timeoutMs: 15_000, stderr: false });
      const png = Buffer.from(shot.out, "base64");
      if (shot.code !== 0 || png.length === 0) throw new HttpError(500, "Could not capture the screen.");
      return send(response, 200, png, "image/png");
    }
    if (method === "POST" && op === "exec") {
      const body = await readJson(request);
      if (typeof body.command !== "string" || !body.command || body.command.length > 8_000) {
        throw new HttpError(400, "A command is required.");
      }
      const seconds = Math.min(Math.max(Number(body.timeoutSeconds) || 30, 1), 300);
      touch(name);
      const result = await docker(["exec", "-w", "/vercel/sandbox", name, "bash", "-c", body.command], { timeoutMs: seconds * 1000 });
      return send(response, 200, {
        exitCode: result.timedOut ? null : result.code,
        stdout: String(result.stdout).slice(0, MAX_OUTPUT),
        stderr: String(result.stderr).slice(0, MAX_OUTPUT),
        timedOut: result.timedOut,
      });
    }
    if (op === "file" || op === "list") {
      const path = url.searchParams.get("path") ?? "";
      if (!isWorkspacePath(path)) throw new HttpError(400, "Files must live inside /vercel/sandbox.");
      touch(name);
      if (method === "PUT" && op === "file") {
        const content = await readBody(request, MAX_FILE_BYTES);
        const write = await docker(["exec", "-i", name, "bash", "-c", 'mkdir -p "$(dirname "$1")" && cat > "$1"', "_", path], { input: content });
        return write.code === 0 ? send(response, 200, { ok: true }) : send(response, 500, { error: "Could not write the file." });
      }
      if (method === "GET" && op === "file") {
        const read = await docker(["exec", name, "bash", "-c", `test -f "$1" && head -c ${MAX_FILE_BYTES} "$1"`, "_", path], { binary: true });
        return read.code === 0 ? send(response, 200, read.stdout, "application/octet-stream") : send(response, 404, { error: "No such file." });
      }
      if (method === "GET" && op === "list") {
        const list = await docker(
          ["exec", name, "bash", "-c", `find "$1" -mindepth 1 -maxdepth 1 -printf '%y\\t%s\\t%f\\n' 2>/dev/null | head -n 200`, "_", path],
        );
        return send(response, 200, { listing: list.stdout });
      }
    }
    return send(response, 404, { error: "Not found." });
  } catch (error) {
    if (error instanceof HttpError) return send(response, error.status, { error: error.message });
    if (error instanceof ActionError) return send(response, 422, { error: error.message });
    console.error(error);
    return send(response, 500, { error: "Host error." });
  }
});

// The live view (noVNC in the browser) connects here with a ticket Rearvy signed; see live.mjs.
server.on("upgrade", (request, socket) =>
  handleLiveUpgrade(request, socket, {
    secret: TOKEN,
    isRunning: async (name) => (await state(name)) === "running",
    touch,
  }),
);

// Idle desktops are stopped so the free machine's memory goes to whoever is working.
setInterval(async () => {
  for (const name of await runningNames()) {
    const seen = lastUsed.get(name);
    if (seen === undefined) lastUsed.set(name, Date.now());
    else if (Date.now() - seen > IDLE_MS) await serialize(name, async () => {
      closeShell(name);
      await docker(["stop", "-t", "3", name]);
    }).catch(() => undefined);
  }
}, 60_000).unref();

server.listen(PORT, BIND, () => console.log(`Rearvy desktop host on ${BIND}:${PORT}`));
