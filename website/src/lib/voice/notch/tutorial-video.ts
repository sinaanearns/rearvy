import type { NotchCard } from "./notch-cards";

/**
 * "Teach me how to edit" when the right software is not on screen: instead of
 * describing unrelated things, Maria offers the best tutorial video she can
 * find. The result is a card in the notch; pressing its row opens the video.
 */

export type TutorialVideo = { title: string; url: string };

type SearchHit = { title?: unknown; url?: unknown };

const MAX_TOPIC_CHARS = 120;

export function cleanTopic(raw: unknown): string {
  return typeof raw === "string"
    ? raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_TOPIC_CHARS)
    : "";
}

/** A normal YouTube watch link, or null. Playlists, channels and other hosts are not a single video. */
export function toWatchUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return null;
    const host = url.hostname.replace(/^www\.|^m\./, "");
    if (host === "youtube.com" && url.pathname === "/watch") {
      const id = url.searchParams.get("v");
      return id && /^[\w-]{6,20}$/.test(id) ? `https://www.youtube.com/watch?v=${id}` : null;
    }
    if (host === "youtu.be") {
      const id = url.pathname.slice(1);
      return /^[\w-]{6,20}$/.test(id) ? `https://www.youtube.com/watch?v=${id}` : null;
    }
    return null;
  } catch {
    return null;
  }
}

/** The first search result that is a single YouTube video. */
export function pickYouTubeVideo(results: readonly SearchHit[]): TutorialVideo | null {
  for (const hit of results) {
    const url = toWatchUrl(hit?.url);
    if (!url) continue;
    const title = typeof hit.title === "string"
      ? hit.title.replace(/\s*[-|–]\s*YouTube\s*$/i, "").replace(/\s+/g, " ").trim().slice(0, 120)
      : "";
    return { title: title || "Tutorial video", url };
  }
  return null;
}

export function youtubeSearchUrl(topic: string): string {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(`${topic} tutorial`)}`;
}

/** The card shown in the notch; a row opens its link. Always has something to press. */
export function videoCard(topic: string, video: TutorialVideo | null, id: string): Extract<NotchCard, { kind: "file-list" }> {
  const item = video
    ? { name: video.title, folder: false, path: null, url: video.url, sizeBytes: null, modifiedIso: null }
    : { name: `Search YouTube: ${topic}`, folder: false, path: null, url: youtubeSearchUrl(topic), sizeBytes: null, modifiedIso: null };
  return {
    kind: "file-list",
    id,
    title: video ? `Best video to learn: ${topic}` : `Tutorials for: ${topic}`,
    source: "cloud",
    items: [item],
    total: 1,
  };
}

/** Browser side: asks the server for the video. Never throws; null means "offer the search instead". */
export async function findTutorialVideo({
  topic,
  token,
  fetcher = fetch,
  timeoutMs = 10_000,
}: {
  topic: string;
  token: string;
  fetcher?: typeof fetch;
  timeoutMs?: number;
}): Promise<TutorialVideo | null> {
  const clean = cleanTopic(topic);
  if (!clean || !token) return null;
  try {
    const response = await fetcher("/api/voice/tutorial-video", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ topic: clean }),
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return null;
    const payload: unknown = await response.json().catch(() => null);
    const video = payload && typeof payload === "object" ? (payload as { video?: SearchHit }).video : null;
    const url = toWatchUrl(video?.url);
    return url && typeof video?.title === "string" ? { title: video.title.slice(0, 120), url } : null;
  } catch {
    return null;
  }
}
