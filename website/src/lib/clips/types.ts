/**
 * Rearvy Clip Studio — shared types.
 *
 * The clipping pipeline turns a long-form source video (YouTube link or a
 * direct media URL) into short vertical clips with burned-in karaoke captions.
 *
 * Stages run in order: input -> download -> transcribe -> highlight -> render -> ready
 */

export const CLIP_STAGE_IDS = [
  "input",
  "download",
  "transcribe",
  "highlight",
  "render",
  "ready",
] as const;

export type ClipStageId = (typeof CLIP_STAGE_IDS)[number];

export type ClipStageStatus = "idle" | "active" | "completed" | "error";

export type ClipJobStatus =
  | "queued"
  | "processing"
  | "completed"
  | "failed"
  | "cancelled";

export type ClipAspectRatio = "9:16" | "1:1" | "16:9";

export const CLIP_CAPTION_STYLES = [
  "karaoke_yellow",
  "neon_emerald",
  "minimal_white",
  "bold_punch",
  "none",
] as const;

export type ClipCaptionStyle = (typeof CLIP_CAPTION_STYLES)[number];

export interface ClipStage {
  id: ClipStageId;
  title: string;
  subtitle: string;
  status: ClipStageStatus;
  /** 0-100 */
  progress: number;
  logs: string[];
  startedAt?: string;
  completedAt?: string;
}

export interface ClipWordToken {
  word: string;
  /** seconds, relative to the source video */
  start: number;
  end: number;
}

export interface ClipTranscriptSegment {
  id: number;
  start: number;
  end: number;
  text: string;
  words: ClipWordToken[];
  speaker?: string;
}

export interface ClipHighlight {
  id: string;
  title: string;
  /** The opening line that has to earn the first three seconds. */
  hook: string;
  /** Why the model believes this moment performs. */
  reasoning: string;
  /** 0-100 */
  viralityScore: number;
  startTime: number;
  endTime: number;
  duration: number;
  tags: string[];
  transcriptText?: string;
  aspectRatio: ClipAspectRatio;
  captionStyle: ClipCaptionStyle;
  /** Populated once the renderer finishes. */
  videoUrl?: string;
  thumbnailUrl?: string;
  fileSizeBytes?: number;
  renderError?: string;
  /** Suggested copy for publishing. */
  suggestedCaption?: string;
  suggestedHashtags?: string[];
}

export interface ClipJobOptions {
  clipCount: number;
  minDurationSeconds: number;
  maxDurationSeconds: number;
  aspectRatio: ClipAspectRatio;
  captionStyle: ClipCaptionStyle;
  language: string;
  /** Optional creative steer, e.g. "focus on the funding advice". */
  focus?: string;
}

export interface ClipJobSource {
  url: string;
  kind: "youtube" | "url" | "upload" | "sample";
  title?: string;
  channel?: string;
  durationSeconds?: number;
  thumbnailUrl?: string;
  videoId?: string;
}

export interface ClipJob {
  id: string;
  userId: string;
  chatId?: string | null;
  projectId?: string | null;
  /** Set when the job was started by a chat tool call, so the card can re-attach. */
  toolCallId?: string | null;
  status: ClipJobStatus;
  currentStage: ClipStageId;
  source: ClipJobSource;
  options: ClipJobOptions;
  stages: Record<ClipStageId, ClipStage>;
  clips: ClipHighlight[];
  transcriptSegmentCount: number;
  /** Trimmed preview so the library page stays light. */
  transcriptPreview: ClipTranscriptSegment[];
  error?: string;
  errorHint?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

/** The payload the chat tool returns and the in-chat card renders. */
export interface ClipJobSnapshot {
  jobId: string;
  kind: "clip_job";
  /** Where the job was started, so the library can link back to that chat. */
  chatId?: string | null;
  status: ClipJobStatus;
  currentStage: ClipStageId;
  source: ClipJobSource;
  options: ClipJobOptions;
  stages: ClipStage[];
  clips: ClipHighlight[];
  error?: string;
  errorHint?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  /** Overall 0-100 across every stage. */
  overallProgress: number;
  message: string;
}

export const DEFAULT_CLIP_OPTIONS: ClipJobOptions = {
  clipCount: 3,
  minDurationSeconds: 15,
  maxDurationSeconds: 60,
  aspectRatio: "9:16",
  captionStyle: "karaoke_yellow",
  language: "en",
};

const STAGE_DEFINITIONS: Record<ClipStageId, { title: string; subtitle: string }> = {
  input: { title: "Source", subtitle: "Validating the link" },
  download: { title: "Download", subtitle: "Pulling the media" },
  transcribe: { title: "Transcribe", subtitle: "Word-level timing" },
  highlight: { title: "Find moments", subtitle: "Ranked for retention" },
  render: { title: "Cut & caption", subtitle: "Vertical render" },
  ready: { title: "Ready", subtitle: "Clips available" },
};

export function createInitialStages(): Record<ClipStageId, ClipStage> {
  return CLIP_STAGE_IDS.reduce(
    (acc, id) => {
      acc[id] = {
        id,
        title: STAGE_DEFINITIONS[id].title,
        subtitle: STAGE_DEFINITIONS[id].subtitle,
        status: "idle",
        progress: 0,
        logs: [],
      };
      return acc;
    },
    {} as Record<ClipStageId, ClipStage>
  );
}

/**
 * Weighted so the progress bar tracks wall-clock time rather than stage count —
 * downloading and rendering dominate a real run.
 */
const STAGE_WEIGHTS: Record<ClipStageId, number> = {
  input: 2,
  download: 28,
  transcribe: 25,
  highlight: 10,
  render: 33,
  ready: 2,
};

export function computeOverallProgress(
  stages: Record<ClipStageId, ClipStage>
): number {
  const total = CLIP_STAGE_IDS.reduce((sum, id) => sum + STAGE_WEIGHTS[id], 0);
  const earned = CLIP_STAGE_IDS.reduce((sum, id) => {
    const stage = stages[id];
    if (!stage) return sum;
    const ratio = stage.status === "completed" ? 1 : stage.progress / 100;
    return sum + STAGE_WEIGHTS[id] * Math.max(0, Math.min(1, ratio));
  }, 0);

  return Math.round((earned / total) * 100);
}

export function toClipJobSnapshot(job: ClipJob, message?: string): ClipJobSnapshot {
  const overallProgress = computeOverallProgress(job.stages);

  return {
    jobId: job.id,
    kind: "clip_job",
    chatId: job.chatId ?? null,
    status: job.status,
    currentStage: job.currentStage,
    source: job.source,
    options: job.options,
    stages: CLIP_STAGE_IDS.map((id) => job.stages[id]).filter(Boolean),
    clips: job.clips,
    error: job.error,
    errorHint: job.errorHint,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    completedAt: job.completedAt,
    overallProgress,
    message: message ?? describeClipJob(job, overallProgress),
  };
}

export function describeClipJob(job: ClipJob, overallProgress: number): string {
  if (job.status === "failed") {
    return job.error
      ? `Clipping failed: ${job.error}`
      : "Clipping failed before any clips were rendered.";
  }

  if (job.status === "cancelled") {
    return "Clipping was cancelled.";
  }

  if (job.status === "completed") {
    const rendered = job.clips.filter((clip) => clip.videoUrl).length;
    return rendered > 0
      ? `${rendered} vertical ${rendered === 1 ? "clip is" : "clips are"} ready from "${
          job.source.title || job.source.url
        }".`
      : "The pipeline finished but no clips were rendered.";
  }

  const stage = job.stages[job.currentStage];
  return `${stage?.title ?? "Working"} — ${overallProgress}% complete.`;
}
