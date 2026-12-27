import "server-only";

import fs from "fs";
import { stat } from "fs/promises";
import path from "path";

import { createServerLogger } from "@/lib/server-logger";
import { extractYouTubeVideoId } from "@/lib/ai/youtube-downloader";
import {
  getClipRuntimeCapability,
  runProcess,
  runProcessOrThrow,
} from "./runtime";
import type { ClipJobSource } from "./types";

const log = createServerLogger("ClipDownloader");

export interface ClipDownloadResult {
  videoPath: string;
  audioPath: string;
  source: ClipJobSource;
}

export type ClipProgressReporter = (progress: number, message: string) => void;

/**
 * yt-dlp accepts a URL as argv, but we still refuse anything that is not a plain
 * http(s) URL so a crafted "url" can never reach the process as an option flag.
 */
export function normalizeSourceUrl(rawUrl: string): {
  url: string;
  kind: ClipJobSource["kind"];
  videoId?: string;
} {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed) {
    throw new Error("A source video URL is required.");
  }

  if (trimmed.startsWith("-")) {
    throw new Error("Invalid source URL.");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(
      `"${trimmed}" is not a valid URL. Paste a full link starting with https://`
    );
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Only http(s) links can be clipped.");
  }

  const videoId = extractYouTubeVideoId(parsed.toString());
  if (videoId) {
    return {
      url: `https://www.youtube.com/watch?v=${videoId}`,
      kind: "youtube",
      videoId,
    };
  }

  return { url: parsed.toString(), kind: "url" };
}

interface YtDlpMetadata {
  title?: string;
  fulltitle?: string;
  duration?: number;
  channel?: string;
  uploader?: string;
  thumbnail?: string;
  is_live?: boolean;
  live_status?: string;
}

/**
 * Conventional drop-in locations for an exported cookies.txt, checked when
 * YTDLP_COOKIES_FILE is not set. Saving the file to one of these is the whole
 * setup — no env var, no restart.
 */
const COOKIE_FILE_CANDIDATES = [
  "youtube-cookies.txt",
  ".secrets/youtube-cookies.txt",
  "../youtube-cookies.txt",
  "../.secrets/youtube-cookies.txt",
];

export function resolveCookiesFile(): string | null {
  const configured = process.env.YTDLP_COOKIES_FILE?.trim();
  if (configured) {
    return fs.existsSync(configured) ? configured : null;
  }

  for (const candidate of COOKIE_FILE_CANDIDATES) {
    // Cookie files are operator-provided local secrets, never deploy-time
    // dependencies. Do not trace candidate parent folders into the server.
    const resolved = path.resolve(/* turbopackIgnore: true */ process.cwd(), candidate);
    if (fs.existsSync(resolved)) {
      return resolved;
    }
  }

  return null;
}

export function baseYtDlpArgs(): string[] {
  const args = ["--no-playlist", "--no-warnings", "--no-progress", "--ignore-config"];

  // YouTube rejects unauthenticated clients from an increasing share of networks.
  // A cookies file is the reliable answer; browser extraction is best-effort
  // because Chrome and Edge now encrypt their cookie stores.
  const cookiesFile = resolveCookiesFile();
  if (cookiesFile) {
    args.push("--cookies", cookiesFile);
  }

  const cookiesFromBrowser = process.env.YTDLP_COOKIES_FROM_BROWSER?.trim();
  if (!cookiesFile && cookiesFromBrowser) {
    args.push("--cookies-from-browser", cookiesFromBrowser);
  }

  // Escape hatch for when YouTube breaks a client: yt-dlp's default rotation can
  // be overridden without a code change.
  const playerClient = process.env.YTDLP_PLAYER_CLIENT?.trim();
  if (playerClient) {
    args.push("--extractor-args", `youtube:player_client=${playerClient}`);
  }

  const proxy = process.env.YTDLP_PROXY?.trim();
  if (proxy) {
    args.push("--proxy", proxy);
  }

  return args;
}

/**
 * YouTube's anti-bot responses arrive as raw yt-dlp stderr, which is useless in a
 * chat card. Each branch here names the actual remedy instead.
 */
function friendlyDownloadError(stderr: string, kind: ClipJobSource["kind"]): string {
  const text = stderr.toLowerCase();

  if (text.includes("sign in to confirm") || text.includes("not a bot")) {
    return "YouTube is challenging this machine with a bot check, so the video cannot be downloaded without a signed-in session. Point YTDLP_COOKIES_FILE at an exported cookies.txt (or set YTDLP_COOKIES_FROM_BROWSER to a browser that is fully closed), then try again.";
  }

  // A 403 on the media stream — extraction succeeded but the CDN refused the
  // fetch. Almost always a stale yt-dlp, occasionally the same gating as above.
  if (text.includes("403") || text.includes("forbidden")) {
    return "YouTube refused to serve the video data (HTTP 403). This usually means yt-dlp is out of date — run `python -m pip install -U yt-dlp` — or that this network needs a signed-in session via YTDLP_COOKIES_FILE.";
  }

  if (text.includes("no video formats found")) {
    return "yt-dlp could not find any downloadable format for this video. Update yt-dlp (`python -m pip install -U yt-dlp`); if it persists, YouTube is gating this video for unauthenticated clients.";
  }

  if (text.includes("failed to decrypt") || text.includes("could not copy") || text.includes("cookie database")) {
    return "yt-dlp could not read cookies from the configured browser — modern Chrome and Edge encrypt them, and the database is locked while the browser is running. Export a cookies.txt instead and set YTDLP_COOKIES_FILE.";
  }

  if (text.includes("video unavailable") || text.includes("private video")) {
    return "That video is unavailable or private, so it cannot be downloaded.";
  }

  if (text.includes("is not a valid url") || text.includes("unsupported url")) {
    return kind === "youtube"
      ? "That YouTube link could not be read."
      : "That link is not a supported video source.";
  }

  if (text.includes("members-only") || text.includes("join this channel")) {
    return "That video is members-only, so it cannot be downloaded.";
  }

  if (text.includes("live event will begin") || text.includes("is live")) {
    return "That video is a live stream. Wait until the stream ends and the replay is published.";
  }

  const tail = stderr.trim().split("\n").filter(Boolean).slice(-2).join(" ");
  return tail || "The download failed.";
}

async function fetchMetadata(
  ytdlp: string[],
  url: string
): Promise<YtDlpMetadata | null> {
  try {
    const result = await runProcess(
      ytdlp[0],
      [...ytdlp.slice(1), ...baseYtDlpArgs(), "--dump-single-json", "--skip-download", url],
      { timeoutMs: 90_000, maxOutputChars: 20_000_000 }
    );

    if (result.code !== 0) {
      log.warn("yt-dlp metadata probe failed", { code: result.code });
      return null;
    }

    const firstLine = result.stdout.trim().split("\n").find((line) => line.startsWith("{"));
    return firstLine ? (JSON.parse(firstLine) as YtDlpMetadata) : null;
  } catch (error) {
    log.warn("yt-dlp metadata probe threw", error);
    return null;
  }
}

/** yt-dlp writes `[download]  42.3% of ...` to stdout; map that onto our range. */
function parseDownloadPercent(chunk: string): number | null {
  const matches = chunk.match(/\[download\]\s+(\d{1,3}(?:\.\d+)?)%/g);
  if (!matches || matches.length === 0) {
    return null;
  }

  const last = matches[matches.length - 1].match(/(\d{1,3}(?:\.\d+)?)%/);
  return last ? Number(last[1]) : null;
}

async function probeDuration(
  ffprobe: string,
  filePath: string
): Promise<number | null> {
  try {
    const result = await runProcess(
      ffprobe,
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        filePath,
      ],
      { timeoutMs: 60_000 }
    );

    const value = Number(result.stdout.trim());
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

export async function downloadClipSource(params: {
  rawUrl: string;
  workspaceDir: string;
  onProgress?: ClipProgressReporter;
  signal?: AbortSignal;
}): Promise<ClipDownloadResult> {
  const { rawUrl, workspaceDir, onProgress, signal } = params;
  const capability = await getClipRuntimeCapability();

  if (!capability.available || !capability.ytdlp || !capability.ffmpeg) {
    throw new Error(capability.reason || "Clip tooling is unavailable.");
  }

  const { url, kind, videoId } = normalizeSourceUrl(rawUrl);
  const ytdlp = capability.ytdlp;

  onProgress?.(5, "Reading source metadata…");
  const meta = await fetchMetadata(ytdlp, url);

  if (meta?.is_live || meta?.live_status === "is_live") {
    throw new Error(
      "That video is currently live. Clipping needs a finished video with a stable timeline."
    );
  }

  const title = meta?.title || meta?.fulltitle || "Source video";
  onProgress?.(12, `Downloading "${title}"…`);

  const outputTemplate = path.join(workspaceDir, "source.%(ext)s");

  // Cap the pull at 1080p: the render target is 1080x1920, so a 4K source only
  // costs bandwidth and disk without improving the output.
  const downloadArgs = [
    ...ytdlp.slice(1),
    ...baseYtDlpArgs(),
    "--newline",
    "-f",
    "bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=1080]+bestaudio/best[height<=1080]/best",
    "--merge-output-format",
    "mp4",
    "--output",
    outputTemplate,
    url,
  ];

  const download = await runProcess(ytdlp[0], downloadArgs, {
    timeoutMs: 30 * 60 * 1000,
    signal,
    onStdout: (chunk) => {
      const percent = parseDownloadPercent(chunk);
      if (percent !== null) {
        // Map yt-dlp's 0-100 onto 12-70 of this stage.
        onProgress?.(12 + Math.round((percent / 100) * 58), `Downloading… ${percent.toFixed(0)}%`);
      }
    },
  });

  if (download.code !== 0) {
    throw new Error(friendlyDownloadError(download.stderr, kind));
  }

  const videoPath = await resolveDownloadedFile(workspaceDir);
  if (!videoPath) {
    throw new Error("yt-dlp finished but no media file was written.");
  }

  onProgress?.(74, "Extracting audio for transcription…");

  // A mono 16 kHz m4a is a fraction of the video size and is all the speech
  // models need, which keeps the upload to the transcription API small.
  const audioPath = path.join(workspaceDir, "source-audio.m4a");
  await runProcessOrThrow(
    capability.ffmpeg,
    [
      "-y",
      "-i",
      videoPath,
      "-vn",
      "-ac",
      "1",
      "-ar",
      "16000",
      "-c:a",
      "aac",
      "-b:a",
      "64k",
      audioPath,
    ],
    { label: "ffmpeg (audio extract)", timeoutMs: 15 * 60 * 1000, signal }
  );

  const durationSeconds =
    meta?.duration ??
    (capability.ffprobe ? await probeDuration(capability.ffprobe, videoPath) : null) ??
    0;

  onProgress?.(100, `Media ready — ${title} (${Math.round(durationSeconds)}s).`);

  return {
    videoPath,
    audioPath,
    source: {
      url,
      kind,
      videoId,
      title,
      channel: meta?.channel || meta?.uploader,
      durationSeconds,
      thumbnailUrl: meta?.thumbnail,
    },
  };
}

async function resolveDownloadedFile(workspaceDir: string): Promise<string | null> {
  const { readdir } = await import("fs/promises");
  const entries = await readdir(workspaceDir);
  const candidates = entries.filter(
    (entry) => entry.startsWith("source.") && !entry.endsWith(".part")
  );

  if (candidates.length === 0) {
    return null;
  }

  // Prefer mp4, then whatever is largest.
  const mp4 = candidates.find((entry) => entry.endsWith(".mp4"));
  if (mp4) {
    return path.join(workspaceDir, mp4);
  }

  let largest: { file: string; size: number } | null = null;
  for (const candidate of candidates) {
    const filePath = path.join(workspaceDir, candidate);
    const info = await stat(filePath);
    if (!largest || info.size > largest.size) {
      largest = { file: filePath, size: info.size };
    }
  }

  return largest?.file ?? null;
}
