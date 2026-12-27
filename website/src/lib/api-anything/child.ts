import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

/**
 * API Anything keeps its state under one directory chosen by the
 * `API_ANYTHING_HOME` environment variable, read for the whole process. A
 * server handles many owners at once, so every call runs in its own child
 * process with its own home: no owner's cookies can reach another's call.
 */

let packageDir: string | null = null;

/**
 * The installed package's root (holds dist/ and the bundled sites/). Found on
 * disk rather than through `require.resolve`, which a server bundler may
 * rewrite into a module id: the app directory locally and on Vercel, or the
 * repository root when the server runs from there.
 */
export function apiAnythingPackageDir(): string {
  if (packageDir) return packageDir;
  const candidates = [
    process.env.API_ANYTHING_PACKAGE_DIR,
    path.join(process.cwd(), "node_modules", "api-anything"),
    path.join(process.cwd(), "website", "node_modules", "api-anything"),
  ].filter((candidate): candidate is string => Boolean(candidate));
  const found = candidates.find((candidate) => existsSync(path.join(candidate, "dist", "execute.js")));
  if (!found) throw new Error("The API Anything package is not installed with this server.");
  packageDir = found;
  return found;
}

/**
 * Only what Node, DNS, TLS and proxies need. Server secrets (Firebase,
 * encryption keys, provider tokens) never reach the child.
 */
const PASSED_ENV = [
  "PATH",
  "Path",
  "SystemRoot",
  "SYSTEMROOT",
  "windir",
  "TEMP",
  "TMP",
  "TMPDIR",
  "HOME",
  "USERPROFILE",
  "LANG",
  "TZ",
  "HTTPS_PROXY",
  "HTTP_PROXY",
  "NO_PROXY",
  "https_proxy",
  "http_proxy",
  "no_proxy",
  "NODE_EXTRA_CA_CERTS",
  // Set when the server itself runs inside Electron (the desktop runtime).
  "ELECTRON_RUN_AS_NODE",
];

export function childEnv(home: string, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env = {} as NodeJS.ProcessEnv;
  for (const key of PASSED_ENV) {
    if (base[key] !== undefined) env[key] = base[key];
  }
  env.API_ANYTHING_HOME = home;
  return env;
}

export type ChildRun = {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  overflow: boolean;
};

export type ChildRunOptions = {
  args: string[];
  env: NodeJS.ProcessEnv;
  stdin?: string;
  timeoutMs: number;
  maxOutputBytes?: number;
  execPath?: string;
};

/** Runs a Node child with an argument array (never a shell), a timeout and an output cap. */
export function runNodeChild(options: ChildRunOptions): Promise<ChildRun> {
  const maxOutputBytes = options.maxOutputBytes ?? 4 * 1024 * 1024;
  return new Promise((resolve, reject) => {
    const child = spawn(options.execPath ?? process.execPath, options.args, {
      env: options.env,
      shell: false,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let size = 0;
    let timedOut = false;
    let overflow = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, options.timeoutMs);

    const collect = (sink: Buffer[]) => (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxOutputBytes) {
        if (!overflow) {
          overflow = true;
          child.kill();
        }
        return;
      }
      sink.push(chunk);
    };
    child.stdout.on("data", collect(stdout));
    child.stderr.on("data", collect(stderr));
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        code,
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
        timedOut,
        overflow,
      });
    });
    child.stdin.on("error", () => {
      // The child may exit before reading its input; its exit code reports why.
    });
    child.stdin.end(options.stdin ?? "");
  });
}

/** The last line of stdout that parses as a JSON object (API Anything prints one compact line). */
export function lastJsonLine(stdout: string): Record<string, unknown> | null {
  const lines = stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index];
    if (!line.startsWith("{")) continue;
    try {
      const value = JSON.parse(line) as unknown;
      if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
    } catch {
      // Not JSON; keep looking.
    }
  }
  return null;
}
