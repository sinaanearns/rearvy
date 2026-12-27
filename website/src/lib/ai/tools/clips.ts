import { tool } from "ai";
import { z } from "zod";

import { createServerLogger } from "@/lib/server-logger";
import { CLIP_CAPTION_STYLES, toClipJobSnapshot } from "@/lib/clips/types";
import type { ToolContext } from "../types";

const log = createServerLogger("ClipTools");

// The clip engine spawns ffmpeg and yt-dlp and is marked `server-only`. Loading
// it lazily inside execute() keeps it out of every chat turn that never clips,
// and keeps the tool registry importable from non-server contexts such as tests.
const loadClipEngine = async () => {
  const [jobStore, pipeline, runtime] = await Promise.all([
    import("@/lib/clips/job-store"),
    import("@/lib/clips/pipeline"),
    import("@/lib/clips/runtime"),
  ]);

  return { ...jobStore, ...pipeline, ...runtime };
};

export const clipVideoInputSchema = z.object({
  sourceUrl: z
    .string()
    .trim()
    .min(1)
    .describe(
      "The YouTube link (or any direct video URL) to clip. Must be a full https:// URL."
    ),
  clipCount: z
    .number()
    .int()
    .min(1)
    .max(8)
    .default(3)
    .describe("How many clips to produce. Default 3."),
  minDurationSeconds: z
    .number()
    .int()
    .min(5)
    .max(180)
    .default(15)
    .describe("Shortest acceptable clip length in seconds."),
  maxDurationSeconds: z
    .number()
    .int()
    .min(10)
    .max(240)
    .default(60)
    .describe("Longest acceptable clip length in seconds."),
  aspectRatio: z
    .enum(["9:16", "1:1", "16:9"])
    .default("9:16")
    .describe("Output frame. 9:16 for Shorts/Reels/TikTok, 1:1 for feed, 16:9 for landscape."),
  captionStyle: z
    .enum(CLIP_CAPTION_STYLES)
    .default("karaoke_yellow")
    .describe(
      "Burned-in caption style. 'karaoke_yellow' and 'neon_emerald' animate word by word, 'bold_punch' is larger, 'minimal_white' is plain, 'none' skips captions."
    ),
  layout: z
    .enum(["crop", "fit_blur"])
    .default("crop")
    .describe(
      "'crop' fills the vertical frame from the centre — best for a single talking head. 'fit_blur' keeps the whole original frame over a blurred background — best for screen shares, gameplay, or multiple people on screen."
    ),
  language: z
    .string()
    .default("en")
    .describe("Spoken language code for transcription, or 'auto' to detect."),
  focus: z
    .string()
    .max(300)
    .optional()
    .describe(
      "Optional creative direction from the user, e.g. 'only the parts about pricing'."
    ),
});

export type ClipVideoInput = z.infer<typeof clipVideoInputSchema>;

export function clipVideo(ctx: ToolContext) {
  return tool({
    description:
      "Turn a long video (YouTube link or direct video URL) into short vertical clips with burned-in captions. " +
      "Downloads the video, transcribes it with word-level timing, ranks the strongest standalone moments, and renders each one. " +
      "Returns immediately with a job that streams live progress into the chat — do not call this repeatedly for the same video. " +
      "For an explicit clipping request, ask for any missing preferences with askUser before calling this unless the user already said what they want. " +
      "If the user only pasted a neutral YouTube link, the chat will ask whether to clip it before this tool runs.",
    inputSchema: clipVideoInputSchema,
    execute: async (input: ClipVideoInput, { toolCallId }) => {
      const { getClipRuntimeCapability, startClipJob, ClipRuntimeUnavailableError } =
        await loadClipEngine();

      const capability = await getClipRuntimeCapability();
      if (!capability.available) {
        return {
          kind: "clip_job_unavailable" as const,
          ok: false,
          message:
            capability.reason ||
            "Video clipping is not available in this Rearvy runtime.",
          hint:
            capability.hint ||
            "Run clipping from the Rearvy desktop app or a self-hosted runtime with ffmpeg and yt-dlp installed.",
          missing: capability.missing,
        };
      }

      try {
        const job = await startClipJob({
          userId: ctx.userId,
          sourceUrl: input.sourceUrl,
          chatId: ctx.chatId,
          projectId: ctx.projectId,
          toolCallId,
          layout: input.layout,
          options: {
            clipCount: input.clipCount,
            minDurationSeconds: input.minDurationSeconds,
            maxDurationSeconds: input.maxDurationSeconds,
            aspectRatio: input.aspectRatio,
            captionStyle: input.captionStyle,
            language: input.language,
            focus: input.focus,
          },
        });

        log.info("Clip job started from chat", {
          jobId: job.id,
          chatId: ctx.chatId,
        });

        return toClipJobSnapshot(
          job,
          `Clipping started. Rearvy is downloading the video, transcribing it, picking the ${input.clipCount} strongest moments, and rendering them as ${input.aspectRatio} clips. Progress updates live in this card — no need to ask again.`
        );
      } catch (error) {
        if (error instanceof ClipRuntimeUnavailableError) {
          return {
            kind: "clip_job_unavailable" as const,
            ok: false,
            message: error.message,
            hint: error.hint,
          };
        }

        const message =
          error instanceof Error ? error.message : "Could not start clipping.";
        log.error("Failed to start clip job from chat", error);

        return {
          kind: "clip_job_error" as const,
          ok: false,
          message,
        };
      }
    },
  });
}

export const getClipJobStatusInputSchema = z.object({
  jobId: z
    .string()
    .trim()
    .min(1)
    .describe("The clip job id returned by clipVideo."),
});

export function getClipJobStatus(ctx: ToolContext) {
  return tool({
    description:
      "Check the current state of a clip job started by clipVideo, including which clips have finished rendering. " +
      "The in-chat card already updates on its own, so only call this when the user explicitly asks about progress or about an older job.",
    inputSchema: getClipJobStatusInputSchema,
    execute: async ({ jobId }) => {
      const { loadClipJob } = await loadClipEngine();

      const job = await loadClipJob(jobId, ctx.userId);
      if (!job) {
        return {
          kind: "clip_job_error" as const,
          ok: false,
          message: `No clip job found with id ${jobId}.`,
        };
      }

      return toClipJobSnapshot(job);
    },
  });
}

export const listClipLibraryInputSchema = z.object({
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .default(10)
    .describe("How many recent clip jobs to return."),
  thisChatOnly: z
    .boolean()
    .default(false)
    .describe("Restrict results to clips created in the current chat."),
});

export function listClipLibrary(ctx: ToolContext) {
  return tool({
    description:
      "List the user's saved clip jobs and rendered clips from the Clip Library. " +
      "Use when the user asks what clips they have, or wants to find a clip they made earlier.",
    inputSchema: listClipLibraryInputSchema,
    execute: async ({ limit, thisChatOnly }) => {
      const { listClipJobs } = await loadClipEngine();

      const jobs = await listClipJobs({
        userId: ctx.userId,
        limit,
        chatId: thisChatOnly ? ctx.chatId : null,
      });

      const renderedCount = jobs.reduce(
        (sum, job) => sum + job.clips.filter((clip) => clip.videoUrl).length,
        0
      );

      return {
        kind: "clip_library" as const,
        ok: true,
        jobCount: jobs.length,
        clipCount: renderedCount,
        jobs: jobs.map((job) => ({
          jobId: job.id,
          status: job.status,
          title: job.source.title || job.source.url,
          sourceUrl: job.source.url,
          createdAt: job.createdAt,
          clips: job.clips
            .filter((clip) => clip.videoUrl)
            .map((clip) => ({
              id: clip.id,
              title: clip.title,
              viralityScore: clip.viralityScore,
              duration: clip.duration,
              videoUrl: clip.videoUrl,
              thumbnailUrl: clip.thumbnailUrl,
            })),
        })),
        message:
          jobs.length === 0
            ? "No clips in the library yet. Send a YouTube link and ask to clip it."
            : `${renderedCount} clips across ${jobs.length} jobs. The full library lives at /library.`,
      };
    },
  });
}
