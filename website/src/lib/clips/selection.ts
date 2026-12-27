/**
 * Clip boundary maths.
 *
 * The model proposes approximate timestamps; these helpers turn them into cuts
 * that land on real word boundaries, respect the requested length window, and do
 * not repeat each other. Pure functions so the edge cases are testable.
 */

import type { ClipJobOptions, ClipTranscriptSegment, ClipWordToken } from "./types";

export function flattenWords(segments: ClipTranscriptSegment[]): ClipWordToken[] {
  return segments
    .flatMap((segment) => segment.words)
    .filter((word) => Number.isFinite(word.start) && Number.isFinite(word.end))
    .sort((left, right) => left.start - right.start);
}

/**
 * Snaps a proposed range outward to the words that actually fall inside it, so a
 * clip never opens or closes on half a syllable.
 */
export function snapToWordBoundaries(
  words: ClipWordToken[],
  startTime: number,
  endTime: number
): { start: number; end: number; text: string } {
  if (words.length === 0) {
    return { start: startTime, end: endTime, text: "" };
  }

  const firstIndex = words.findIndex((word) => word.end > startTime);
  const startIndex = firstIndex === -1 ? words.length - 1 : firstIndex;

  let endIndex = startIndex;
  for (let index = startIndex; index < words.length; index += 1) {
    if (words[index].start >= endTime) {
      break;
    }
    endIndex = index;
  }

  const spoken = words.slice(startIndex, endIndex + 1);
  if (spoken.length === 0) {
    return { start: startTime, end: endTime, text: "" };
  }

  return {
    // A small lead-in avoids clipping the attack of the first consonant.
    start: Math.max(0, Number((spoken[0].start - 0.12).toFixed(3))),
    end: Number((spoken[spoken.length - 1].end + 0.28).toFixed(3)),
    text: spoken.map((word) => word.word).join(" "),
  };
}

/**
 * Fits a range into the requested duration window, trimming what is too long and
 * extending what is too short. Returns null when no usable clip remains.
 */
export function clampDuration(
  start: number,
  end: number,
  options: Pick<ClipJobOptions, "minDurationSeconds" | "maxDurationSeconds">,
  sourceDuration: number
): { start: number; end: number } | null {
  let safeStart = Math.max(0, start);
  let safeEnd = end;

  if (sourceDuration > 0) {
    safeEnd = Math.min(safeEnd, sourceDuration);
  }

  if (safeEnd - safeStart <= 0) {
    return null;
  }

  if (safeEnd - safeStart > options.maxDurationSeconds) {
    safeEnd = safeStart + options.maxDurationSeconds;
  }

  if (safeEnd - safeStart < options.minDurationSeconds) {
    // Extend forward into remaining runtime first, then backward.
    const wanted = options.minDurationSeconds - (safeEnd - safeStart);
    const roomAfter = sourceDuration > 0 ? sourceDuration - safeEnd : wanted;
    safeEnd += Math.min(wanted, Math.max(0, roomAfter));

    const stillShort = options.minDurationSeconds - (safeEnd - safeStart);
    if (stillShort > 0) {
      safeStart = Math.max(0, safeStart - stillShort);
    }
  }

  if (safeEnd - safeStart < 3) {
    return null;
  }

  return {
    start: Number(safeStart.toFixed(3)),
    end: Number(safeEnd.toFixed(3)),
  };
}

/**
 * Rejects a candidate that repeats more than a third of an already-accepted clip,
 * which is what stops a batch from shipping three cuts of the same sentence.
 */
export function overlapsAccepted(
  candidate: { start: number; end: number },
  accepted: Array<{ startTime: number; endTime: number }>,
  maxOverlapRatio = 0.33
): boolean {
  const candidateLength = candidate.end - candidate.start;
  if (candidateLength <= 0) {
    return false;
  }

  return accepted.some((clip) => {
    const overlap =
      Math.min(candidate.end, clip.endTime) - Math.max(candidate.start, clip.startTime);
    return overlap > 0 && overlap > candidateLength * maxOverlapRatio;
  });
}

/**
 * A long podcast blows past any sane context window. Sampling lines evenly keeps
 * the whole timeline represented instead of only the opening minutes.
 */
export function buildTranscriptText(
  segments: ClipTranscriptSegment[],
  maxChars = 90_000
): string {
  const lines = segments.map((segment) => {
    const speaker = segment.speaker ? `${segment.speaker}: ` : "";
    return `[${segment.start.toFixed(1)}-${segment.end.toFixed(1)}] ${speaker}${segment.text}`;
  });

  const joined = lines.join("\n");
  if (joined.length <= maxChars) {
    return joined;
  }

  const stride = Math.ceil(joined.length / maxChars);
  const sampled = lines.filter((_, index) => index % stride === 0);
  return sampled.join("\n").slice(0, maxChars);
}

export function normalizeHashtag(tag: string): string {
  const cleaned = tag.trim().replace(/^#+/, "").replace(/[^A-Za-z0-9_]/g, "");
  return cleaned ? `#${cleaned}` : "";
}
