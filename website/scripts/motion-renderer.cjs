"use strict";
// No dependency on Next, Electron IPC, or the lifetime of the submitting tab.
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { spawn } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { pipeline } = require("node:stream/promises");
const { publishFile } = require("./motion-publish.cjs");
const [dir, executable, deadline] = process.argv.slice(2);
const file = (name) => path.join(dir, name);
const input = (name) => path.join(dir, "input", name);
const status = JSON.parse(fs.readFileSync(file("status.json"), "utf8"));
const prefix = "/" + randomBytes(32).toString("hex") + "/";
let browser,
  profile,
  origin,
  saving = false,
  finished = false;
function save(state, progress = status.progress, error) {
  Object.assign(status, { state, progress, error });
  fs.writeFileSync(file("status.tmp"), JSON.stringify(status));
  publishFile(file("status.tmp"), file("status.json"));
}
function finish(state, error) {
  if (finished) return;
  finished = true;
  clearInterval(watch);
  server.close();
  server.closeAllConnections();
  browser?.kill();
  if (fs.existsSync(file("cancel"))) state = "cancelled";
  try {
    if (state === "ready") publishFile(file("partial"), file("video.mp4"));
    save(state, state === "ready" ? 100 : status.progress, error);
  } catch {
    save("failed", status.progress, "Could not save the export.");
  }
  for (const target of [profile, file("input"), file("partial")]) {
    if (!target) continue;
    fs.rm(
      target,
      { recursive: true, force: true, maxRetries: 10, retryDelay: 200 },
      () => {},
    );
  }
}
function failed(reason) {
  if (finished) return;
  const detail = typeof reason === "number"
    ? `Browser exited with code ${reason}.`
    : reason instanceof Error && /^[A-Z_]+$/.test(reason.code || "")
      ? `Renderer error ${reason.code}.`
      : "Check disk space and browser support.";
  finish(
    "failed",
    "The video renderer stopped. " + detail,
  );
}
function serve(res, filename, type) {
  res.writeHead(200, {
    "Content-Type": type,
    "Content-Length": fs.statSync(filename).size,
  });
  fs.createReadStream(filename)
    .on("error", () => res.destroy())
    .pipe(res);
}
async function handle(req, res) {
  const post = req.method === "POST";
  if (
    finished ||
    "http://" + req.headers.host !== origin ||
    !req.url.startsWith(prefix) ||
    (post ? req.headers.origin !== origin : req.method !== "GET")
  ) {
    res.writeHead(403).end();
    return;
  }
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; script-src 'self'; connect-src 'self'; media-src blob:; img-src blob: data:; frame-ancestors 'none'",
  );
  const key = req.url.slice(prefix.length);
  if (!post) {
    if (key === "")
      return res
        .writeHead(200, { "Content-Type": "text/html" })
        .end('<!doctype html><script defer src="engine.js"></script>');
    if (key === "engine.js")
      return serve(
        res,
        path.join(__dirname, "generated", "motion-renderer.js"),
        "text/javascript",
      );
    if (key === "plan")
      return serve(res, input("plan.json"), "application/json");
    if (plan.files.includes(key))
      return serve(res, input(key), plan.types[key]);
  } else if (/^progress\/\d{1,2}$/.test(key)) {
    const n = Number(key.slice(9));
    if (n > status.progress) save("rendering", n);
    return res.end();
  } else if (key === "failed") {
    let message = "";
    for await (const part of req) {
      message += part;
      if (message.length > 512) break;
    }
    res.end();
    return finish("failed", message.slice(0, 240) || "Render failed.");
  } else if (key === "result" && !saving) {
    saving = true;
    const size = Number(req.headers["content-length"]);
    if (!(size > 32 && size <= 192 * 1024 * 1024)) throw Error();
    await pipeline(req, fs.createWriteStream(file("partial"), { flags: "wx" }));
    if (finished) return;
    const header = Buffer.alloc(8);
    const fd = fs.openSync(file("partial"), "r");
    try {
      fs.readSync(fd, header);
    } finally {
      fs.closeSync(fd);
    }
    if (header.toString("ascii", 4) !== "ftyp") throw Error();
    res.end();
    return finish("ready");
  }
  res.writeHead(404).end();
}
const server = http.createServer((req, res) => handle(req, res).catch(failed));
const watch = setInterval(() => {
  if (fs.existsSync(file("cancel"))) finish("cancelled");
  else if (Date.now() >= Number(deadline))
    finish("failed", "Export exceeded the rendering time limit.");
}, 500);
let plan;
try {
  plan = JSON.parse(fs.readFileSync(input("plan.json"), "utf8"));
  // Windows can keep Crashpad files open after Chromium exits. Keep them
  // separate so the user can remove the export immediately.
  profile = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "rearvy-render-"));
  server.on("error", failed).listen(0, "127.0.0.1", () => {
    origin = "http://127.0.0.1:" + server.address().port;
    save("rendering");
    browser = spawn(
      executable,
      [
        "--headless=new",
        "--user-data-dir=" + profile,
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-networking",
        "--disable-extensions",
        "--disable-component-update",
        "--disable-sync",
        "--disable-background-timer-throttling",
        "--disable-renderer-backgrounding",
        "--disable-backgrounding-occluded-windows",
        "--autoplay-policy=no-user-gesture-required",
        origin + prefix,
      ],
      { windowsHide: true, stdio: "ignore" },
    );
    browser.once("error", failed).once("exit", failed);
  });
} catch (error) {
  failed(error);
}
