import "server-only";

import { z } from "zod";

import { createServerLogger } from "@/lib/server-logger";
import { aiCompletionService } from "@/lib/ai/model-router";
import {
  buildTranscriptText,
  clampDuration,
  flattenWords,
  normalizeHashtag,
  overlapsAccepted,
  snapToWordBoundaries,
} from "./selection";
import type { ClipProgressReporter } from "./downloader";
import type {
  ClipHighlight,
  ClipJobOptions,
  ClipTranscriptSegment,
} from "./types";

const log = createServerLogger("ClipHighlights");

const highlightSchema = z.object({
  clips: z
    .array(
      z.object({
        title: z.string().min(1).max(90),
        hook: z.string().min(1).max(240),
        reasoning: z.string().min(1).max(400),
        viralityScore: z.number().min(0).max(100),
        startTime: z.number().min(0),
        endTime: z.number().min(0),
        tags: z.array(z.string().max(30)).max(6).default([]),
        suggestedCaption: z.string().max(300).optional(),
        suggestedHashtags: z.array(z.string().max(40)).max(10).default([]),
      })
    )
    .min(1),
});

function pickCaptionStyle(
  options: ClipJobOptions,
  index: number
): ClipHighlight["captionStyle"] {
  if (options.captionStyle !== "karaoke_yellow") {
    return options.captionStyle;
  }

  // Alternate the two high-contrast styles so a batch does not look identical.
  return index % 2 === 0 ? "karaoke_yellow" : "neon_emerald";
}

export async function detectClipHighlights(params: {
  segments: ClipTranscriptSegment[];
  options: ClipJobOptions;
  sourceTitle: string;
  sourceDuration: number;
  userId?: string;
  chatId?: string | null;
  onProgress?: ClipProgressReporter;
}): Promise<ClipHighlight[]> {
  const { segments, options, sourceTitle, sourceDuration, userId, chatId, onProgress } =
    params;

  onProgress?.(15, "Reading the transcript for standalone moments…");

  const transcriptText = buildTranscriptText(segments);
  const words = flattenWords(segments);
  // Ask for extra candidates so boundary snapping and overlap rejection still
  // leave enough survivors to hit the requested count.
  const requested = Math.min(10, Math.max(1, options.clipCount) + 2);

  const system = `You are a senior short-form video editor who has shipped thousands of Shorts, Reels, and TikToks.
You select moments from a long transcript that work as standalone vertical clips.

Rules you never break:
- A clip must be self-contained. A viewer with zero context must understand it.
- The first sentence is the hook. It must provoke curiosity, state a contrarian claim, or promise a payoff.
- The clip must end on a resolution — a punchline, a conclusion, or a call to action. Never mid-thought.
- Prefer specific stories, numbers, strong opinions, and emotional beats over generic advice.
- Never select intros, outros, sponsor reads, housekeeping, or crosstalk.
- Timestamps must come from the transcript and must be inside the video duration.
- Clips must not overlap each other.`;

  const prompt = `Source video: "${sourceTitle}"
Video duration: ${Math.round(sourceDuration)} seconds
Clips wanted: ${requested}
Each clip must be between ${options.minDurationSeconds} and ${options.maxDurationSeconds} seconds.
${options.focus ? `Creative direction from the user: ${options.focus}\n` : ""}
TRANSCRIPT (timestamps in seconds):
${transcriptText}

For each clip provide:
- title: a punchy 3-8 word title
- hook: the exact opening line, quoted from the transcript
- reasoning: one sentence on why this retains attention
- viralityScore: 0-100, honest and differentiated (do not give everything 90+)
- startTime / endTime: seconds within the video
- tags: 2-4 short topic tags
- suggestedCaption: a ready-to-post caption, under 200 characters
- suggestedHashtags: 3-6 relevant hashtags

Return the clips ranked by viralityScore, highest first.`;

  onProgress?.(35, "Ranking moments for hook strength and retention…");

  let raw: z.infer<typeof highlightSchema>;
  try {
    const result = await aiCompletionService.generateObject({
      task: "json_classification",
      schema: highlightSchema,
      system,
      prompt,
      temperature: 0.3,
      maxOutputTokens: 4000,
      timeoutMs: 120_000,
      userId,
      chatId: chatId ?? undefined,
    });
    raw = result.object;
  } catch (error) {
    log.error("Highlight detection failed", error);
    throw new Error(
      error instanceof Error
        ? `Could not rank highlights: ${error.message}`
        : "Could not rank highlights."
    );
  }

  onProgress?.(70, `Model proposed ${raw.clips.length} candidate moments.`);

  const accepted: ClipHighlight[] = [];
  const sorted = [...raw.clips].sort((a, b) => b.viralityScore - a.viralityScore);

  for (const candidate of sorted) {
    if (accepted.length >= options.clipCount) {
      break;
    }

    if (candidate.endTime <= candidate.startTime) {
      continue;
    }

    const snapped = snapToWordBoundaries(words, candidate.startTime, candidate.endTime);
    const bounded = clampDuration(snapped.start, snapped.end, options, sourceDuration);
    if (!bounded) {
      continue;
    }

    if (overlapsAccepted(bounded, accepted)) {
      continue;
    }

    const index = accepted.length;
    accepted.push({
      id: `clip_${Date.now().toString(36)}_${index + 1}`,
      title: candidate.title.trim(),
      hook: candidate.hook.trim(),
      reasoning: candidate.reasoning.trim(),
      viralityScore: Math.round(candidate.viralityScore),
      startTime: bounded.start,
      endTime: bounded.end,
      duration: Number((bounded.end - bounded.start).toFixed(2)),
      tags: candidate.tags.map((tag) => tag.trim()).filter(Boolean),
      transcriptText: snapped.text,
      aspectRatio: options.aspectRatio,
      captionStyle: pickCaptionStyle(options, index),
      suggestedCaption: candidate.suggestedCaption?.trim(),
      suggestedHashtags: candidate.suggestedHashtags
        .map(normalizeHashtag)
        .filter(Boolean),
    });
  }

  if (accepted.length === 0) {
    throw new Error(
      "No moment in this video held up as a standalone clip. Try a longer video, or widen the clip length range."
    );
  }

  onProgress?.(100, `Selected ${accepted.length} clips to render.`);
  return accepted;
}
