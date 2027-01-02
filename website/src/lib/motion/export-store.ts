import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, existsSync, promises as fs } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import {
  exportSchema,
  renderInputs,
  renderLimitMs,
  maxInputBytes,
  type RenderState,
} from "./export-plan";

const worker = path.join(process.cwd(), "scripts", "motion-renderer.cjs");
const engine = path.join(
  process.cwd(),
  "scripts",
  "generated",
  "motion-renderer.js",
);
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const retention = 7 * 86400000;
const active = (j: RenderState) =>
  j.state === "queued" || j.state === "rendering";
export function renderer() {
  if (
    process.env.NODE_ENV !== "development" &&
    process.env.REARVY_TRUSTED_LOCAL_RUNTIME !== "1" &&
    !process.env.REARVY_MOTION_STORAGE
  )
    return;
  if (!existsSync(worker) || !existsSync(engine)) return;
  return [
    process.env.REARVY_MOTION_BROWSER,
    ...[
      process.env.ProgramFiles,
      process.env["ProgramFiles(x86)"],
      process.env.LOCALAPPDATA,
    ].flatMap((root) =>
      root
        ? [
            path.join(root, "Google/Chrome/Application/chrome.exe"),
            path.join(root, "Microsoft/Edge/Application/msedge.exe"),
          ]
        : [],
    ),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/microsoft-edge",
  ].find((p): p is string => !!p && path.isAbsolute(p) && existsSync(p));
}
function workspace(uid: string) {
  return path.resolve(
    process.env.REARVY_MOTION_STORAGE ||
      path.join(homedir(), ".rearvy", "motion-exports"),
    createHash("sha256").update(uid).digest("hex"),
  );
}
async function lookup(
  root: string,
  id: string,
): Promise<RenderState | undefined> {
  if (!uuid.test(id)) return;
  try {
    const dir = path.join(root, id);
    const job: RenderState = JSON.parse(
      await fs.readFile(path.join(dir, "status.json"), "utf8"),
    );
    if (job.id !== id) return;
    if (Date.now() - job.created > retention) {
      await fs.rm(dir, { recursive: true, force: true });
      return;
    }
    if (active(job) && Date.now() - job.created > renderLimitMs + 30000) {
      await fs.rm(path.join(dir, "input"), { recursive: true, force: true });
      return {
        ...job,
        state: "failed",
        error: "The export was interrupted. Please render again.",
      };
    }
    return job;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}
export async function listExports(uid: string) {
  const root = workspace(uid);
  if (!existsSync(root)) return [];
  const jobs = await Promise.all(
    (await fs.readdir(root)).map((id) => lookup(root, id)),
  );
  return jobs
    .filter((j): j is RenderState => !!j)
    .sort((a, b) => b.created - a.created);
}
export async function changeExport(uid: string, id: string, cancel: boolean) {
  const root = workspace(uid),
    job = await lookup(root, id);
  if (!job || active(job) !== cancel) return false;
  const dir = path.join(root, id);
  if (cancel) await fs.writeFile(path.join(dir, "cancel"), "");
  else await fs.rm(dir, { recursive: true, force: true });
  return true;
}
export async function downloadExport(uid: string, id: string) {
  const root = workspace(uid);
  if ((await lookup(root, id))?.state !== "ready") return;
  const mp4 = path.join(root, id, "video.mp4");
  const stat = await fs.stat(mp4);
  return new Response(Readable.toWeb(createReadStream(mp4)) as ReadableStream, {
    headers: {
      "Content-Type": "video/mp4",
      "Content-Length": String(stat.size),
      "Cache-Control": "private, no-store",
      "Content-Disposition":
        'attachment; filename="Rearvy-' + id.slice(0, 8) + '.mp4"',
    },
  });
}

export class ExportError extends Error {}
function launch(dir: string, browser: string, created: number) {
  // Keep API credentials and the user's browser profile out of the worker.
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: process.env.NODE_ENV,
    ELECTRON_RUN_AS_NODE: "1",
  };
  for (const name of [
    "PATH",
    "SystemRoot",
    "TEMP",
    "TMP",
    "HOME",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "ProgramFiles",
    "ProgramFiles(x86)",
    "WINDIR",
    "LANG",
    "TMPDIR",
    "SystemDrive",
  ]) {
    if (process.env[name]) env[name] = process.env[name];
  }
  return new Promise<void>((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [worker, dir, browser, String(created + renderLimitMs)],
      { env, detached: true, windowsHide: true, stdio: "ignore" },
    );
    child.once("error", reject).once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}
export async function queueExport(
  uid: string,
  form: FormData,
  browser: string,
) {
  const raw = form.get("plan");
  const parsed = exportSchema.safeParse(
    typeof raw === "string" && raw.length < 256000 ? JSON.parse(raw) : null,
  );
  if (!parsed.success)
    throw new ExportError("Check your video settings and duration.");
  const plan = parsed.data;
  const files = new Map<string, File>();
  let total = 0;
  for (const name of [...renderInputs, "voice"]) {
    const part = form.get(name);
    if (!part) continue;
    const type =
      name === "source"
        ? /^video\/(mp4|webm|quicktime|x-m4v|ogg)$/
        : name === "soundtrack" || name === "voice" || name === "vocals"
          ? /^audio\/(wav|x-wav|mpeg|mp4|aac|ogg|flac|webm|x-m4a)$/
          : /^image\/png$/;
    if (
      typeof part === "string" ||
      !part.size ||
      !type.test(part.type) ||
      (total += part.size) > maxInputBytes
    )
      throw new ExportError(
        "Use supported video, audio or PNG inputs up to 160 MB combined.",
      );
    files.set(name, part);
  }
  if (plan.settings.edit && !files.has("source"))
    throw new ExportError("Choose source footage.");
  const root = workspace(uid),
    id = randomUUID(),
    dir = path.join(root, id),
    input = path.join(dir, "input");
  await fs.mkdir(root, { recursive: true, mode: 0o700 });
  const lock = path.join(root, "submitting");
  if (
    existsSync(lock) &&
    (await fs.stat(lock)).mtimeMs < Date.now() - renderLimitMs
  )
    await fs.rmdir(lock).catch(() => {});
  try {
    await fs.mkdir(lock);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST")
      throw new ExportError("An export is already being submitted.");
    throw error;
  }
  try {
    const jobs = await listExports(uid);
    if (jobs.some(active))
      throw new ExportError("Wait for your current export or cancel it first.");
    if (jobs.length >= 10)
      throw new ExportError("Remove an older export to make room.");
    await fs.mkdir(input, { recursive: true, mode: 0o700 });
    const types: Record<string, string> = {};
    for (const [name, part] of files) {
      types[name] = part.type;
      await fs.writeFile(
        path.join(input, name),
        part.stream() as unknown as AsyncIterable<Uint8Array>,
      );
    }
    await fs.writeFile(
      path.join(input, "plan.json"),
      JSON.stringify({ ...plan, files: Object.keys(types), types }),
    );
    const job: RenderState = {
      id,
      title: plan.settings.title.trim().slice(0, 80) || "Video edit",
      created: Date.now(),
      progress: 0,
      state: "queued",
    };
    await fs.writeFile(path.join(dir, "status.tmp"), JSON.stringify(job));
    await fs.rename(
      path.join(dir, "status.tmp"),
      path.join(dir, "status.json"),
    );
    await launch(dir, browser, job.created);
    return job;
  } catch (error) {
    await fs.rm(dir, { recursive: true, force: true });
    throw error;
  } finally {
    await fs.rmdir(lock);
  }
}
