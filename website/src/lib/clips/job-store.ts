import "server-only";

import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { createServerLogger } from "@/lib/server-logger";
import {
  CLIP_STAGE_IDS,
  computeOverallProgress,
  createInitialStages,
  type ClipJob,
  type ClipJobOptions,
  type ClipJobSource,
  type ClipStageId,
  type ClipStageStatus,
} from "./types";

const log = createServerLogger("ClipJobStore");

const MAX_LOGS_PER_STAGE = 60;
/** Progress ticks are frequent; only flush to Firestore this often. */
const FIRESTORE_FLUSH_INTERVAL_MS = 4000;

type JobListener = (job: ClipJob) => void;

interface ClipStoreState {
  jobs: Map<string, ClipJob>;
  listeners: Map<string, Set<JobListener>>;
  controllers: Map<string, AbortController>;
  pendingFlush: Map<string, NodeJS.Timeout>;
  lastFlushAt: Map<string, number>;
}

/**
 * Dev-mode module reloads would otherwise orphan in-flight jobs and their SSE
 * subscribers, so the registry lives on globalThis.
 */
const globalStore = globalThis as unknown as {
  __rearvyClipStore?: ClipStoreState;
};

function getState(): ClipStoreState {
  if (!globalStore.__rearvyClipStore) {
    globalStore.__rearvyClipStore = {
      jobs: new Map(),
      listeners: new Map(),
      controllers: new Map(),
      pendingFlush: new Map(),
      lastFlushAt: new Map(),
    };
  }

  return globalStore.__rearvyClipStore;
}

function jobsCollection() {
  return adminDb.collection(COLLECTIONS.CLIP_JOBS);
}

export function createClipJob(params: {
  id: string;
  userId: string;
  chatId?: string | null;
  projectId?: string | null;
  toolCallId?: string | null;
  source: ClipJobSource;
  options: ClipJobOptions;
}): ClipJob {
  const now = new Date().toISOString();

  const job: ClipJob = {
    id: params.id,
    userId: params.userId,
    chatId: params.chatId ?? null,
    projectId: params.projectId ?? null,
    toolCallId: params.toolCallId ?? null,
    status: "queued",
    currentStage: "input",
    source: params.source,
    options: params.options,
    stages: createInitialStages(),
    clips: [],
    transcriptSegmentCount: 0,
    transcriptPreview: [],
    createdAt: now,
    updatedAt: now,
  };

  getState().jobs.set(job.id, job);
  return job;
}

export function getLiveClipJob(jobId: string): ClipJob | null {
  return getState().jobs.get(jobId) ?? null;
}

export function subscribeToClipJob(jobId: string, listener: JobListener): () => void {
  const state = getState();
  const listeners = state.listeners.get(jobId) ?? new Set<JobListener>();
  listeners.add(listener);
  state.listeners.set(jobId, listeners);

  return () => {
    const current = state.listeners.get(jobId);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) {
      state.listeners.delete(jobId);
    }
  };
}

function notify(job: ClipJob) {
  const listeners = getState().listeners.get(job.id);
  if (!listeners) return;

  for (const listener of listeners) {
    try {
      listener(job);
    } catch (error) {
      log.warn("Clip job listener threw", { jobId: job.id, error });
    }
  }
}

export function registerClipJobController(jobId: string, controller: AbortController) {
  getState().controllers.set(jobId, controller);
}

export function cancelClipJob(jobId: string): boolean {
  const state = getState();
  const controller = state.controllers.get(jobId);
  if (!controller) {
    return false;
  }

  controller.abort();
  state.controllers.delete(jobId);
  return true;
}

export function releaseClipJobController(jobId: string) {
  getState().controllers.delete(jobId);
}

export function updateClipStage(
  job: ClipJob,
  stageId: ClipStageId,
  update: {
    status?: ClipStageStatus;
    progress?: number;
    log?: string;
  }
): void {
  const stage = job.stages[stageId];
  if (!stage) return;

  const now = new Date().toISOString();

  if (update.status) {
    if (update.status === "active" && stage.status === "idle") {
      stage.startedAt = now;
    }
    if (update.status === "completed" || update.status === "error") {
      stage.completedAt = now;
    }
    stage.status = update.status;
  }

  if (typeof update.progress === "number") {
    // Never let a stage bar go backwards while it is still running.
    stage.progress =
      stage.status === "completed"
        ? 100
        : Math.max(stage.progress, Math.max(0, Math.min(100, Math.round(update.progress))));
  }

  if (stage.status === "completed") {
    stage.progress = 100;
  }

  if (update.log) {
    stage.logs.push(`[${new Date().toLocaleTimeString()}] ${update.log}`);
    if (stage.logs.length > MAX_LOGS_PER_STAGE) {
      stage.logs.splice(0, stage.logs.length - MAX_LOGS_PER_STAGE);
    }
  }

  if (update.status === "active") {
    job.currentStage = stageId;
  }

  job.updatedAt = now;
  touch(job);
}

/** Advance every earlier stage to completed when a later one starts. */
export function beginClipStage(job: ClipJob, stageId: ClipStageId, message: string) {
  const index = CLIP_STAGE_IDS.indexOf(stageId);
  for (let i = 0; i < index; i += 1) {
    const previous = job.stages[CLIP_STAGE_IDS[i]];
    if (previous && previous.status === "active") {
      previous.status = "completed";
      previous.progress = 100;
      previous.completedAt = new Date().toISOString();
    }
  }

  if (job.status === "queued") {
    job.status = "processing";
  }

  updateClipStage(job, stageId, { status: "active", progress: 1, log: message });
}

function touch(job: ClipJob) {
  notify(job);
  scheduleFlush(job);
}

export function markClipJobFailed(job: ClipJob, error: string, hint?: string) {
  job.status = "failed";
  job.error = error;
  job.errorHint = hint;
  job.updatedAt = new Date().toISOString();
  updateClipStage(job, job.currentStage, { status: "error", log: error });
  void flushClipJob(job, { immediate: true });
}

export function markClipJobCancelled(job: ClipJob) {
  job.status = "cancelled";
  job.updatedAt = new Date().toISOString();
  updateClipStage(job, job.currentStage, { status: "error", log: "Cancelled by user." });
  void flushClipJob(job, { immediate: true });
}

export function markClipJobCompleted(job: ClipJob) {
  const now = new Date().toISOString();
  job.status = "completed";
  job.completedAt = now;
  job.updatedAt = now;
  updateClipStage(job, "ready", {
    status: "completed",
    progress: 100,
    log: `${job.clips.filter((clip) => clip.videoUrl).length} clips ready.`,
  });
  void flushClipJob(job, { immediate: true });
}

function scheduleFlush(job: ClipJob) {
  const state = getState();
  if (state.pendingFlush.has(job.id)) {
    return;
  }

  const last = state.lastFlushAt.get(job.id) ?? 0;
  const wait = Math.max(0, FIRESTORE_FLUSH_INTERVAL_MS - (Date.now() - last));

  const timer = setTimeout(() => {
    state.pendingFlush.delete(job.id);
    void flushClipJob(job);
  }, wait);

  // Do not hold the process open just to persist progress.
  timer.unref?.();
  state.pendingFlush.set(job.id, timer);
}

function serializeJob(job: ClipJob) {
  return {
    id: job.id,
    user_id: job.userId,
    chat_id: job.chatId ?? null,
    project_id: job.projectId ?? null,
    tool_call_id: job.toolCallId ?? null,
    status: job.status,
    current_stage: job.currentStage,
    overall_progress: computeOverallProgress(job.stages),
    source: job.source,
    options: job.options,
    stages: job.stages,
    clips: job.clips,
    transcript_segment_count: job.transcriptSegmentCount,
    transcript_preview: job.transcriptPreview,
    error: job.error ?? null,
    error_hint: job.errorHint ?? null,
    created_at: job.createdAt,
    updated_at: job.updatedAt,
    completed_at: job.completedAt ?? null,
  };
}

export async function flushClipJob(
  job: ClipJob,
  options: { immediate?: boolean } = {}
): Promise<void> {
  const state = getState();

  if (options.immediate) {
    const pending = state.pendingFlush.get(job.id);
    if (pending) {
      clearTimeout(pending);
      state.pendingFlush.delete(job.id);
    }
  }

  state.lastFlushAt.set(job.id, Date.now());

  try {
    await jobsCollection().doc(job.id).set(serializeJob(job), { merge: true });
  } catch (error) {
    log.error("Failed to persist clip job", { jobId: job.id, error });
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function deserializeJob(data: Record<string, unknown>): ClipJob | null {
  if (typeof data.id !== "string" || typeof data.user_id !== "string") {
    return null;
  }

  const stages = isRecord(data.stages)
    ? (data.stages as ClipJob["stages"])
    : createInitialStages();

  return {
    id: data.id,
    userId: data.user_id,
    chatId: typeof data.chat_id === "string" ? data.chat_id : null,
    projectId: typeof data.project_id === "string" ? data.project_id : null,
    toolCallId: typeof data.tool_call_id === "string" ? data.tool_call_id : null,
    status: (data.status as ClipJob["status"]) || "queued",
    currentStage: (data.current_stage as ClipStageId) || "input",
    source: (data.source as ClipJobSource) || { url: "", kind: "url" },
    options: data.options as ClipJobOptions,
    stages,
    clips: Array.isArray(data.clips) ? (data.clips as ClipJob["clips"]) : [],
    transcriptSegmentCount:
      typeof data.transcript_segment_count === "number" ? data.transcript_segment_count : 0,
    transcriptPreview: Array.isArray(data.transcript_preview)
      ? (data.transcript_preview as ClipJob["transcriptPreview"])
      : [],
    error: typeof data.error === "string" ? data.error : undefined,
    errorHint: typeof data.error_hint === "string" ? data.error_hint : undefined,
    createdAt: typeof data.created_at === "string" ? data.created_at : new Date().toISOString(),
    updatedAt: typeof data.updated_at === "string" ? data.updated_at : new Date().toISOString(),
    completedAt: typeof data.completed_at === "string" ? data.completed_at : undefined,
  };
}

/** Live in-memory state wins; Firestore is the fallback across restarts. */
export async function loadClipJob(
  jobId: string,
  userId: string
): Promise<ClipJob | null> {
  const live = getLiveClipJob(jobId);
  if (live) {
    return live.userId === userId ? live : null;
  }

  try {
    const snapshot = await jobsCollection().doc(jobId).get();
    if (!snapshot.exists) {
      return null;
    }

    const job = deserializeJob({ ...(snapshot.data() ?? {}), id: snapshot.id });
    if (!job || job.userId !== userId) {
      return null;
    }

    // A job still marked processing with no live entry died with its process.
    if (job.status === "processing" || job.status === "queued") {
      job.status = "failed";
      job.error = "This job stopped when the Rearvy runtime restarted.";
      job.errorHint = "Start the clip again to pick up from the beginning.";
    }

    return job;
  } catch (error) {
    log.error("Failed to load clip job", { jobId, error });
    return null;
  }
}

export async function listClipJobs(params: {
  userId: string;
  limit?: number;
  chatId?: string | null;
}): Promise<ClipJob[]> {
  const { userId, limit = 50, chatId } = params;

  try {
    let query = jobsCollection().where("user_id", "==", userId);
    if (chatId) {
      query = query.where("chat_id", "==", chatId);
    }

    const snapshot = await query.limit(Math.min(200, Math.max(1, limit) * 3)).get();
    const jobs = snapshot.docs
      .map((doc) => deserializeJob({ ...doc.data(), id: doc.id }))
      .filter((job): job is ClipJob => job !== null);

    // Sorting client-side keeps this working without a composite index.
    return jobs
      .map((job) => getLiveClipJob(job.id) ?? job)
      .sort(
        (left, right) =>
          new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime()
      )
      .slice(0, limit);
  } catch (error) {
    log.error("Failed to list clip jobs", { userId, error });
    return [];
  }
}

export async function deleteClipJob(jobId: string, userId: string): Promise<boolean> {
  const job = await loadClipJob(jobId, userId);
  if (!job) {
    return false;
  }

  cancelClipJob(jobId);
  getState().jobs.delete(jobId);

  try {
    await jobsCollection().doc(jobId).delete();
  } catch (error) {
    log.error("Failed to delete clip job document", { jobId, error });
    return false;
  }

  return true;
}
