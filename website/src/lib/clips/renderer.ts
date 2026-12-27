import "server-only";

import { stat, writeFile } from "fs/promises";
import path from "path";

import { createServerLogger } from "@/lib/server-logger";
import {
  buildAssSubtitleFile,
  collectClipWords,
} from "./captions";
import {
  clipPublicUrl,
  getClipRuntimeCapability,
  runProcess,
  runProcessOrThrow,
} from "./runtime";
import type { ClipProgressReporter } from "./downloader";
import type {
  ClipAspectRatio,
  ClipHighlight,
  ClipTranscriptSegment,
} from "./types";

const log = createServerLogger("ClipRenderer");

const CAPTION_FONT = process.env.CLIP_CAPTION_FONT || "Arial";

const TARGET_DIMENSIONS: Record<ClipAspectRatio, { width: number; height: number }> = {
  "9:16": { width: 1080, height: 1920 },
  "1:1": { width: 1080, height: 1080 },
  "16:9": { width: 1920, height: 1080 },
};

/**
 * `crop` fills the frame from the centre — right for a single talking head.
 * `fit_blur` keeps the whole 16:9 frame over a blurred zoom of itself — right for
 * screen shares, gameplay, and multi-person shots where a crop loses people.
 */
export type ClipLayout = "crop" | "fit_blur";

interface VideoFilterSpec {
  flag: "-vf" | "-filter_complex";
  value: string;
  /** Stream mapping needed alongside the filter, if any. */
  mapArgs: string[];
}

function buildVideoFilter(params: {
  layout: ClipLayout;
  width: number;
  height: number;
  hasCaptions: boolean;
  subtitleFileName: string;
}): VideoFilterSpec {
  const { layout, width, height, hasCaptions, subtitleFileName } = params;

  // ffmpeg runs with cwd set to the clip workspace, so a bare filename avoids
  // the Windows drive-letter escaping trap in the subtitles filter.
  const captions = hasCaptions ? `,subtitles=${subtitleFileName}` : "";

  if (layout === "fit_blur") {
    const value = [
      `[0:v]split=2[bg][fg]`,
      `[bg]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},gblur=sigma=28,eq=brightness=-0.12[blurred]`,
      `[fg]scale=${width}:${height}:force_original_aspect_ratio=decrease[scaled]`,
      `[blurred][scaled]overlay=(W-w)/2:(H-h)/2,setsar=1${captions}[vout]`,
    ].join(";");

    return {
      flag: "-filter_complex",
      value,
      // filter_complex turns off automatic stream selection, so both the filtered
      // video and the source audio have to be mapped by hand.
      mapArgs: ["-map", "[vout]", "-map", "0:a?"],
    };
  }

  return {
    flag: "-vf",
    value:
      `crop='min(iw,ih*${width}/${height})':'min(ih,iw*${height}/${width})',` +
      `scale=${width}:${height}:flags=lanczos,setsar=1${captions}`,
    mapArgs: [],
  };
}

export interface RenderClipResult {
  videoUrl: string;
  thumbnailUrl?: string;
  fileSizeBytes: number;
}

export async function renderClip(params: {
  jobId: string;
  sourceVideoPath: string;
  workspaceDir: string;
  clip: ClipHighlight;
  transcript: ClipTranscriptSegment[];
  layout?: ClipLayout;
  onProgress?: ClipProgressReporter;
  signal?: AbortSignal;
}): Promise<RenderClipResult> {
  const {
    jobId,
    sourceVideoPath,
    workspaceDir,
    clip,
    transcript,
    layout = "crop",
    onProgress,
    signal,
  } = params;

  const capability = await getClipRuntimeCapability();
  if (!capability.ffmpeg) {
    throw new Error(capability.reason || "ffmpeg is unavailable.");
  }

  const { width, height } = TARGET_DIMENSIONS[clip.aspectRatio] ?? TARGET_DIMENSIONS["9:16"];
  const duration = Math.max(1, clip.endTime - clip.startTime);
  const wantsCaptions = clip.captionStyle !== "none";

  const subtitleFileName = `${clip.id}.ass`;
  let hasCaptions = false;

  if (wantsCaptions) {
    const words = collectClipWords(
      transcript.flatMap((segment) => segment.words),
      clip.startTime,
      clip.endTime
    );
    if (words.length > 0) {
      const ass = buildAssSubtitleFile({
        words,
        style: clip.captionStyle,
        width,
        height,
        clipDuration: duration,
        fontName: CAPTION_FONT,
      });
      await writeFile(path.join(workspaceDir, subtitleFileName), ass, "utf8");
      hasCaptions = true;
      onProgress?.(20, `Built ${words.length} caption words for "${clip.title}".`);
    } else {
      onProgress?.(20, `No caption words fell inside "${clip.title}" — rendering clean.`);
    }
  }

  const outputFileName = `${clip.id}.mp4`;
  const outputPath = path.join(workspaceDir, outputFileName);

  const buildEncodeArgs = (withCaptions: boolean) => {
    const spec = buildVideoFilter({
      layout,
      width,
      height,
      hasCaptions: withCaptions,
      subtitleFileName,
    });

    return [
    "-y",
    "-hide_banner",
    // Fast seek before -i, then accurate_seek so the cut still lands on frame.
    "-accurate_seek",
    "-ss",
    clip.startTime.toFixed(3),
    "-t",
    duration.toFixed(3),
    "-i",
    sourceVideoPath,
    spec.flag,
    spec.value,
    ...spec.mapArgs,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "20",
    "-profile:v",
    "high",
    "-pix_fmt",
    "yuv420p",
    "-r",
    "30",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-ar",
    "48000",
    "-ac",
    "2",
    "-movflags",
    "+faststart",
    outputFileName,
    ];
  };

  const encodeArgs = buildEncodeArgs(hasCaptions);

  onProgress?.(35, `Rendering "${clip.title}" at ${width}x${height}…`);

  const render = await runProcess(capability.ffmpeg, encodeArgs, {
    cwd: workspaceDir,
    timeoutMs: 20 * 60 * 1000,
    signal,
    onStderr: (chunk) => {
      const match = chunk.match(/time=(\d+):(\d{2}):(\d{2})\.(\d{2})/);
      if (!match) return;
      const elapsed =
        Number(match[1]) * 3600 +
        Number(match[2]) * 60 +
        Number(match[3]) +
        Number(match[4]) / 100;
      const ratio = Math.max(0, Math.min(1, elapsed / duration));
      onProgress?.(35 + Math.round(ratio * 55), `Rendering "${clip.title}"…`);
    },
  });

  if (render.code !== 0) {
    if (hasCaptions) {
      // Caption burn-in is the fragile step (missing fonts, odd glyphs). A clean
      // clip beats no clip, so retry once without the subtitles filter.
      log.warn("Caption burn-in failed, retrying without captions", {
        clipId: clip.id,
      });
      onProgress?.(70, `Caption burn-in failed for "${clip.title}" — rendering clean.`);

      await runProcessOrThrow(capability.ffmpeg, buildEncodeArgs(false), {
        cwd: workspaceDir,
        timeoutMs: 20 * 60 * 1000,
        signal,
        label: "ffmpeg (clean render)",
      });
    } else {
      const tail = render.stderr.trim().split("\n").slice(-4).join(" ");
      throw new Error(`ffmpeg failed to render "${clip.title}": ${tail}`);
    }
  }

  const info = await stat(outputPath);
  if (info.size === 0) {
    throw new Error(`ffmpeg produced an empty file for "${clip.title}".`);
  }

  const thumbnailUrl = await renderThumbnail({
    ffmpeg: capability.ffmpeg,
    workspaceDir,
    clipId: clip.id,
    jobId,
    width,
    height,
    signal,
  });

  onProgress?.(100, `"${clip.title}" rendered (${(info.size / 1024 / 1024).toFixed(1)} MB).`);

  return {
    videoUrl: clipPublicUrl(jobId, outputFileName),
    thumbnailUrl,
    fileSizeBytes: info.size,
  };
}

async function renderThumbnail(params: {
  ffmpeg: string;
  workspaceDir: string;
  clipId: string;
  jobId: string;
  width: number;
  height: number;
  signal?: AbortSignal;
}): Promise<string | undefined> {
  const { ffmpeg, workspaceDir, clipId, jobId, width, height, signal } = params;
  const fileName = `${clipId}.jpg`;

  try {
    // One second in avoids a black or fade-in first frame.
    await runProcessOrThrow(
      ffmpeg,
      [
        "-y",
        "-hide_banner",
        "-ss",
        "1",
        "-i",
        `${clipId}.mp4`,
        "-frames:v",
        "1",
        "-vf",
        `scale=${Math.round(width / 2)}:${Math.round(height / 2)}`,
        "-q:v",
        "4",
        fileName,
      ],
      { cwd: workspaceDir, timeoutMs: 60_000, signal, label: "ffmpeg (thumbnail)" }
    );

    return clipPublicUrl(jobId, fileName);
  } catch (error) {
    log.warn("Thumbnail generation failed", { clipId, error });
    return undefined;
  }
}
