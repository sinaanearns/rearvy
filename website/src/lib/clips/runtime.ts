import "server-only";

import { spawn } from "child_process";
import { mkdir } from "fs/promises";
import path from "path";

import { createServerLogger } from "@/lib/server-logger";
import { isManagedWebRuntime } from "@/lib/utils/server-runtime";

const log = createServerLogger("ClipRuntime");

/**
 * The clip pipeline shells out to ffmpeg and yt-dlp, so it only runs where those
 * binaries exist and where the outbound IP is not a datacenter range YouTube
 * throttles. In practice that means the desktop app or a self-hosted runtime —
 * never Vercel's serverless functions.
 */
export const IS_SERVERLESS = Boolean(
  isManagedWebRuntime() || process.env.AWS_LAMBDA_FUNCTION_NAME
);

export type ClipBinary = "ffmpeg" | "ffprobe" | "ytdlp";

export interface ClipRuntimeCapability {
  available: boolean;
  ffmpeg: string | null;
  ffprobe: string | null;
  ytdlp: string[] | null;
  missing: ClipBinary[];
  reason?: string;
  hint?: string;
}

function candidatesFor(binary: ClipBinary): string[][] {
  switch (binary) {
    case "ffmpeg":
      return [
        ...(process.env.FFMPEG_PATH ? [[process.env.FFMPEG_PATH]] : []),
        ["ffmpeg"],
      ];
    case "ffprobe":
      return [
        ...(process.env.FFPROBE_PATH ? [[process.env.FFPROBE_PATH]] : []),
        ["ffprobe"],
      ];
    case "ytdlp":
      return [
        ...(process.env.YTDLP_PATH ? [[process.env.YTDLP_PATH]] : []),
        ["yt-dlp"],
        ["python", "-m", "yt_dlp"],
        ["python3", "-m", "yt_dlp"],
        ["py", "-m", "yt_dlp"],
      ];
  }
}

const VERSION_FLAG: Record<ClipBinary, string> = {
  ffmpeg: "-version",
  ffprobe: "-version",
  ytdlp: "--version",
};

function probe(command: string[], versionFlag: string): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (!settled) {
        settled = true;
        resolve(ok);
      }
    };

    try {
      const child = spawn(command[0], [...command.slice(1), versionFlag], {
        windowsHide: true,
        stdio: "ignore",
      });

      const timer = setTimeout(() => {
        child.kill();
        finish(false);
      }, 8000);

      child.on("error", () => {
        clearTimeout(timer);
        finish(false);
      });

      child.on("close", (code) => {
        clearTimeout(timer);
        finish(code === 0);
      });
    } catch {
      finish(false);
    }
  });
}

async function resolveBinary(binary: ClipBinary): Promise<string[] | null> {
  for (const candidate of candidatesFor(binary)) {
    if (await probe(candidate, VERSION_FLAG[binary])) {
      return candidate;
    }
  }

  return null;
}

let capabilityPromise: Promise<ClipRuntimeCapability> | null = null;

export async function getClipRuntimeCapability(
  options: { refresh?: boolean } = {}
): Promise<ClipRuntimeCapability> {
  if (options.refresh) {
    capabilityPromise = null;
  }

  if (capabilityPromise) {
    return capabilityPromise;
  }

  capabilityPromise = (async () => {
    if (IS_SERVERLESS) {
      return {
        available: false,
        ffmpeg: null,
        ffprobe: null,
        ytdlp: null,
        missing: ["ffmpeg", "ffprobe", "ytdlp"] as ClipBinary[],
        reason:
          "Video clipping cannot run on the serverless deployment — it needs ffmpeg, yt-dlp, and a non-datacenter network path.",
        hint: "Run clipping from the Rearvy desktop app or a self-hosted Rearvy runtime.",
      } satisfies ClipRuntimeCapability;
    }

    const [ffmpeg, ffprobe, ytdlp] = await Promise.all([
      resolveBinary("ffmpeg"),
      resolveBinary("ffprobe"),
      resolveBinary("ytdlp"),
    ]);

    const missing: ClipBinary[] = [];
    if (!ffmpeg) missing.push("ffmpeg");
    if (!ffprobe) missing.push("ffprobe");
    if (!ytdlp) missing.push("ytdlp");

    const capability: ClipRuntimeCapability = {
      available: missing.length === 0,
      ffmpeg: ffmpeg ? ffmpeg[0] : null,
      ffprobe: ffprobe ? ffprobe[0] : null,
      ytdlp,
      missing,
    };

    if (!capability.available) {
      capability.reason = `Missing required tooling: ${missing.join(", ")}.`;
      capability.hint = missing.includes("ytdlp")
        ? "Install yt-dlp (pip install -U yt-dlp) and ffmpeg, then restart Rearvy."
        : "Install ffmpeg (which bundles ffprobe) and restart Rearvy.";
    }

    log.info("Resolved clip runtime capability", {
      available: capability.available,
      missing,
    });

    return capability;
  })();

  return capabilityPromise;
}

/** Public web path clips are served from. */
export const CLIP_PUBLIC_DIR = "media/clips";

export function clipPublicUrl(...segments: string[]): string {
  return `/${[CLIP_PUBLIC_DIR, ...segments].join("/")}`;
}

export function clipStorageRoot(): string {
  return path.resolve(process.cwd(), "public", CLIP_PUBLIC_DIR);
}

export function clipWorkspaceDir(jobId: string): string {
  return path.join(clipStorageRoot(), jobId);
}

export async function ensureClipWorkspace(jobId: string): Promise<string> {
  const dir = clipWorkspaceDir(jobId);
  await mkdir(dir, { recursive: true });
  return dir;
}

export interface RunProcessOptions {
  cwd?: string;
  timeoutMs?: number;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
  maxOutputChars?: number;
  signal?: AbortSignal;
}

export interface RunProcessResult {
  code: number;
  stdout: string;
  stderr: string;
}

/**
 * Spawn without a shell so URLs and file paths can never be interpreted as
 * shell syntax. Every argument is passed through argv.
 */
export function runProcess(
  command: string,
  args: string[],
  options: RunProcessOptions = {}
): Promise<RunProcessResult> {
  const {
    cwd,
    timeoutMs = 20 * 60 * 1000,
    onStdout,
    onStderr,
    maxOutputChars = 200_000,
    signal,
  } = options;

  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };

    const onAbort = () => {
      child.kill("SIGKILL");
      if (!settled) {
        settled = true;
        cleanup();
        reject(new Error("Process cancelled"));
      }
    };

    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      if (!settled) {
        settled = true;
        cleanup();
        reject(
          new Error(
            `${path.basename(command)} timed out after ${Math.round(timeoutMs / 1000)}s`
          )
        );
      }
    }, timeoutMs);

    signal?.addEventListener("abort", onAbort, { once: true });

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (stdout.length < maxOutputChars) {
        stdout += chunk;
      }
      onStdout?.(chunk);
    });

    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      if (stderr.length < maxOutputChars) {
        stderr += chunk;
      }
      onStderr?.(chunk);
    });

    child.on("error", (error) => {
      if (!settled) {
        settled = true;
        cleanup();
        reject(error);
      }
    });

    child.on("close", (code) => {
      if (!settled) {
        settled = true;
        cleanup();
        resolve({ code: code ?? 1, stdout, stderr });
      }
    });
  });
}

export async function runProcessOrThrow(
  command: string,
  args: string[],
  options: RunProcessOptions & { label?: string } = {}
): Promise<RunProcessResult> {
  const { label, ...rest } = options;
  const result = await runProcess(command, args, rest);

  if (result.code !== 0) {
    const tail = result.stderr.trim().split("\n").slice(-6).join("\n");
    throw new Error(
      `${label ?? path.basename(command)} exited with code ${result.code}${
        tail ? `: ${tail}` : ""
      }`
    );
  }

  return result;
}
