/**
 * Maria answers questions about the screen directly, in the notch, without
 * opening a saved chat. This file holds the browser side: shrinking the
 * screenshot and asking the route that reads it.
 */

import { parsePointTags, type ImageSize, type PointTarget } from "./point-tags";
import { extractVideoQuery } from "./teach";

const MAX_EDGE_PX = 1600;
const JPEG_QUALITY = 0.72;

/** A re-encoded screenshot together with the pixel size the model will see. */
export async function screenshotToCompactImage(file: File): Promise<{ dataUrl: string } & ImageSize> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, MAX_EDGE_PX / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Maria could not prepare the screenshot.");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return { dataUrl: canvas.toDataURL("image/jpeg", JPEG_QUALITY), width: canvas.width, height: canvas.height };
  } finally {
    bitmap.close();
  }
}

/** Re-encodes a screenshot as a bounded JPEG data URL so it fits one request. */
export async function screenshotToCompactDataUrl(file: File): Promise<string> {
  return (await screenshotToCompactImage(file)).dataUrl;
}

export type GuidedScreenAnswer = {
  text: string;
  targets: PointTarget[];
  /** Set when the lesson suggests a tutorial video; the words to search for. */
  videoQuery?: string;
};

/**
 * Asks about the screen and also returns the places Maria points at. The
 * reply's `[POINT]` tags are already removed from `text`.
 */
export async function askAboutScreenGuided({
  question,
  screenshot,
  token,
  fetcher = fetch,
  mode = "answer",
  history,
}: {
  question: string;
  screenshot: File;
  token: string;
  fetcher?: typeof fetch;
  /** "teach" asks for a lesson with drawings instead of a short answer. */
  mode?: "answer" | "teach";
  /** The recent conversation, so a follow-up knows what was just discussed. */
  history?: Array<{ role: "user" | "assistant"; text: string }>;
}): Promise<GuidedScreenAnswer> {
  const image = await screenshotToCompactImage(screenshot);
  const response = await fetcher("/api/voice/screen-answer", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      question,
      image: image.dataUrl,
      imageSize: { width: image.width, height: image.height },
      ...(mode === "teach" ? { mode } : {}),
      ...(history && history.length > 0 ? { history: history.slice(-8) } : {}),
    }),
    cache: "no-store",
    // A hung request must end, so the notch never stays on "working".
    // The server stops at about 85 s; this ends first-hand waiting before Maria's voice session gives up at 120 s.
    signal: AbortSignal.timeout(100_000),
  });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok || !payload || typeof payload !== "object") {
    const message =
      payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string"
        ? payload.error
        : "Maria could not read the screen right now.";
    throw new Error(message);
  }
  const raw = "text" in payload && typeof payload.text === "string" ? payload.text.trim() : "";
  const video = extractVideoQuery(raw);
  const parsed = parsePointTags(video.text, { width: image.width, height: image.height }, { mode });
  if (!parsed.text) throw new Error("Maria could not read the screen right now.");
  // A video is only for software that is not on screen: a lesson that drew on the screen needs none.
  return video.query && parsed.targets.length === 0 ? { ...parsed, videoQuery: video.query } : parsed;
}

export async function askAboutScreen(options: Parameters<typeof askAboutScreenGuided>[0]): Promise<string> {
  return (await askAboutScreenGuided(options)).text;
}
