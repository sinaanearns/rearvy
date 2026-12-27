import "server-only";

import { rm } from "fs/promises";

import { createServerLogger } from "@/lib/server-logger";
import { downloadClipSource, normalizeSourceUrl } from "./downloader";
import { detectClipHighlights } from "./highlights";
import {
  beginClipStage,
  createClipJob,
  flushClipJob,
  markClipJobCancelled,
  markClipJobCompleted,
  markClipJobFailed,
  registerClipJobController,
  releaseClipJobController,
  updateClipStage,
} from "./job-store";
import { renderClip, type ClipLayout } from "./renderer";
import {
  clipWorkspaceDir,
  ensureClipWorkspace,
  getClipRuntimeCapability,
} from "./runtime";
import { transcribeClipSource } from "./transcriber";
import {
  DEFAULT_CLIP_OPTIONS,
  type ClipJob,
  type ClipJobOptions,
  type ClipTranscriptSegment,
} from "./types";

const log = createServerLogger("ClipPipeline");

export interface StartClipJobParams {
  userId: string;
  sourceUrl: string;
  options?: Partial<ClipJobOptions>;
  layout?: ClipLayout;
  chatId?: string | null;
  projectId?: string | null;
  toolCallId?: string | null;
}

export class ClipRuntimeUnavailableError extends Error {
  hint?: string;

  constructor(message: string, hint?: string) {
    super(message);
    this.name = "ClipRuntimeUnavailableError";
    this.hint = hint;
  }
}

function resolveOptions(partial?: Partial<ClipJobOptions>): ClipJobOptions {
  const merged = { ...DEFAULT_CLIP_OPTIONS, ...(partial ?? {}) };

  const clipCount = Math.max(1, Math.min(8, Math.round(merged.clipCount)));
  let minDuration = Math.max(5, Math.min(180, Math.round(merged.minDurationSeconds)));
  let maxDuration = Math.max(10, Math.min(240, Math.round(merged.maxDurationSeconds)));

  if (minDuration >= maxDuration) {
    // Keep a usable window rather than rejecting an inverted range outright.
    minDuration = Math.max(5, Math.min(minDuration, maxDuration - 5));
    maxDuration = minDuration + 15;
  }

  return {
    ...merged,
    clipCount,
    minDurationSeconds: minDuration,
    maxDurationSeconds: maxDuration,
    focus: merged.focus?.trim() || undefined,
  };
}

function newJobId(): string {
  return `clip_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Starts the pipeline and returns as soon as the job exists. The caller polls or
 * subscribes for progress — a chat tool call must never block on a render.
 */
export async function startClipJob(params: StartClipJobParams): Promise<ClipJob> {
  const capability = await getClipRuntimeCapability();
  if (!capability.available) {
    throw new ClipRuntimeUnavailableError(
      capability.reason || "Video clipping is not available in this runtime.",
      capability.hint
    );
  }

  const normalized = normalizeSourceUrl(params.sourceUrl);
  const options = resolveOptions(params.options);

  const job = createClipJob({
    id: newJobId(),
    userId: params.userId,
    chatId: params.chatId,
    projectId: params.projectId,
    toolCallId: params.toolCallId,
    source: { url: normalized.url, kind: normalized.kind, videoId: normalized.videoId },
    options,
  });

  const controller = new AbortController();
  registerClipJobController(job.id, controller);

  await flushClipJob(job, { immediate: true });

  // Deliberately not awaited: the pipeline outlives this request.
  void runClipPipeline(job, {
    layout: params.layout ?? "crop",
    signal: controller.signal,
  }).catch((error) => {
    log.error("Clip pipeline crashed", { jobId: job.id, error });
  });

  return job;
}

async function runClipPipeline(
  job: ClipJob,
  runOptions: { layout: ClipLayout; signal: AbortSignal }
): Promise<void> {
  const { layout, signal } = runOptions;
  const workspaceDir = await ensureClipWorkspace(job.id);

  const throwIfCancelled = () => {
    if (signal.aborted) {
      throw new ClipCancelled();
    }
  };

  try {
    // ---- input ----
    beginClipStage(job, "input", `Source accepted: ${job.source.url}`);
    updateClipStage(job, "input", { status: "completed", progress: 100 });

    // ---- download ----
    throwIfCancelled();
    beginClipStage(job, "download", "Fetching the source video…");
    const download = await downloadClipSource({
      rawUrl: job.source.url,
      workspaceDir,
      signal,
      onProgress: (progress, message) =>
        updateClipStage(job, "download", { progress, log: message }),
    });

    job.source = { ...job.source, ...download.source };
    updateClipStage(job, "download", {
      status: "completed",
      progress: 100,
      log: `Downloaded "${job.source.title}".`,
    });

    // ---- transcribe ----
    throwIfCancelled();
    beginClipStage(job, "transcribe", "Transcribing with word-level timing…");
    const transcript = await transcribeClipSource({
      audioPath: download.audioPath,
      language: job.options.language,
      signal,
      onProgress: (progress, message) =>
        updateClipStage(job, "transcribe", { progress, log: message }),
    });

    job.transcriptSegmentCount = transcript.segments.length;
    job.transcriptPreview = transcript.segments.slice(0, 6).map(trimSegmentForPreview);
    updateClipStage(job, "transcribe", {
      status: "completed",
      progress: 100,
      log: `${transcript.segments.length} segments, ${transcript.wordCount} words (${transcript.provider}).`,
    });

    // ---- highlight ----
    throwIfCancelled();
    beginClipStage(job, "highlight", "Ranking the strongest moments…");
    const highlights = await detectClipHighlights({
      segments: transcript.segments,
      options: job.options,
      sourceTitle: job.source.title || "Untitled video",
      sourceDuration: job.source.durationSeconds || 0,
      userId: job.userId,
      chatId: job.chatId,
      onProgress: (progress, message) =>
        updateClipStage(job, "highlight", { progress, log: message }),
    });

    job.clips = highlights;
    updateClipStage(job, "highlight", {
      status: "completed",
      progress: 100,
      log: `Selected ${highlights.length} clips.`,
    });
    await flushClipJob(job, { immediate: true });

    // ---- render ----
    throwIfCancelled();
    beginClipStage(job, "render", `Rendering ${highlights.length} vertical clips…`);

    let rendered = 0;
    for (let index = 0; index < highlights.length; index += 1) {
      throwIfCancelled();
      const clip = highlights[index];
      const stageFloor = Math.round((index / highlights.length) * 100);
      const stageCeiling = Math.round(((index + 1) / highlights.length) * 100);

      try {
        const result = await renderClip({
          jobId: job.id,
          sourceVideoPath: download.videoPath,
          workspaceDir,
          clip,
          transcript: transcript.segments,
          layout,
          signal,
          onProgress: (progress, message) =>
            updateClipStage(job, "render", {
              progress: stageFloor + Math.round(((stageCeiling - stageFloor) * progress) / 100),
              log: message,
            }),
        });

        clip.videoUrl = result.videoUrl;
        clip.thumbnailUrl = result.thumbnailUrl;
        clip.fileSizeBytes = result.fileSizeBytes;
        rendered += 1;

        // Surface each clip as soon as it lands rather than at the end.
        await flushClipJob(job, { immediate: true });
      } catch (error) {
        if (error instanceof ClipCancelled || signal.aborted) {
          throw error;
        }

        const message = error instanceof Error ? error.message : "Render failed.";
        clip.renderError = message;
        log.warn("Clip render failed", { jobId: job.id, clipId: clip.id, message });
        updateClipStage(job, "render", {
          progress: stageCeiling,
          log: `Skipped "${clip.title}": ${message}`,
        });
      }
    }

    if (rendered === 0) {
      throw new Error(
        "Every clip failed to render. Check that ffmpeg can read the downloaded file."
      );
    }

    updateClipStage(job, "render", {
      status: "completed",
      progress: 100,
      log: `${rendered} of ${highlights.length} clips rendered.`,
    });

    // ---- ready ----
    beginClipStage(job, "ready", "Clips are ready.");
    markClipJobCompleted(job);

    await cleanupIntermediates(job.id);
  } catch (error) {
    if (error instanceof ClipCancelled || signal.aborted) {
      markClipJobCancelled(job);
      await cleanupWorkspace(job.id);
    } else {
      const message = error instanceof Error ? error.message : "The clip pipeline failed.";
      const hint =
        error instanceof ClipRuntimeUnavailableError ? error.hint : deriveHint(message);
      markClipJobFailed(job, message, hint);
      await cleanupIntermediates(job.id);
    }
  } finally {
    releaseClipJobController(job.id);
  }
}

class ClipCancelled extends Error {
  constructor() {
    super("Clip job cancelled");
    this.name = "ClipCancelled";
  }
}

function deriveHint(message: string): string | undefined {
  const text = message.toLowerCase();

  if (
    text.includes("bot check") ||
    text.includes("not a bot") ||
    text.includes("cookies") ||
    text.includes("403")
  ) {
    return "Export a cookies.txt from a browser signed in to YouTube (the 'Get cookies.txt LOCALLY' extension works) and save it as youtube-cookies.txt in the website folder. Rearvy picks it up automatically — no restart needed.";
  }

  if (text.includes("assemblyai") || text.includes("transcription provider")) {
    return "Check that ASSEMBLYAI_API_KEY is set and has quota.";
  }

  if (text.includes("no moment")) {
    return "Try a longer source video, or widen the min/max clip length.";
  }

  return undefined;
}

function trimSegmentForPreview(segment: ClipTranscriptSegment): ClipTranscriptSegment {
  return {
    ...segment,
    // Word arrays are the bulk of a transcript and are not needed for a preview.
    words: [],
  };
}

/** Drop the source download but keep the rendered clips and thumbnails. */
async function cleanupIntermediates(jobId: string): Promise<void> {
  if (process.env.CLIP_KEEP_SOURCE === "1") {
    return;
  }

  const dir = clipWorkspaceDir(jobId);
  const { readdir } = await import("fs/promises");
  const path = await import("path");

  try {
    const entries = await readdir(dir);
    await Promise.all(
      entries
        .filter(
          (entry) =>
            entry.startsWith("source") || entry.endsWith(".ass") || entry.endsWith(".part")
        )
        .map((entry) => rm(path.join(dir, entry), { force: true }))
    );
  } catch (error) {
    log.warn("Failed to clean clip intermediates", { jobId, error });
  }
}

async function cleanupWorkspace(jobId: string): Promise<void> {
  try {
    await rm(clipWorkspaceDir(jobId), { recursive: true, force: true });
  } catch (error) {
    log.warn("Failed to remove clip workspace", { jobId, error });
  }
}

export async function removeClipWorkspace(jobId: string): Promise<void> {
  await cleanupWorkspace(jobId);
}
