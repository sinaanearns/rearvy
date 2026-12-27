import { createServerLogger } from "@/lib/server-logger";
import { extractYouTubeVideoId } from "@/lib/ai/youtube-downloader";
import { performWebSearch } from "@/lib/ai/tools/web";

import { clip, fetchApi, parseJson } from "./http";
import {
  ChannelBackendError,
  type BackendHealth,
  type ChannelBackend,
  type ChannelItem,
  type ChannelPayload,
  type ChannelRequest,
} from "./types";

const log = createServerLogger("ChannelYouTube");

const TRANSCRIPT_BLOCK_MS = 30_000;
const YTDLP_TIMEOUT_MS = 90_000;
const YTDLP_MAX_OUTPUT_CHARS = 20_000_000;
const BARE_VIDEO_ID = /^[\w-]{11}$/;

// ---------------------------------------------------------------------------
// Pure helpers (exported for tests)
// ---------------------------------------------------------------------------

/** Accepts a watch / youtu.be / shorts / embed link or a bare 11-character id. */
export function parseVideoTarget(target: string): string | null {
  const trimmed = target.trim();
  if (BARE_VIDEO_ID.test(trimmed)) return trimmed;

  const direct = extractYouTubeVideoId(trimmed);
  if (direct) return direct;

  try {
    const url = new URL(trimmed);
    const host = url.hostname.toLowerCase().replace(/^www\.|^m\./, "");
    if (host === "youtube.com" || host === "youtube-nocookie.com") {
      const [kind, id] = url.pathname.split("/").filter(Boolean);
      if (["shorts", "embed", "live", "v"].includes(kind) && BARE_VIDEO_ID.test(id ?? "")) {
        return id;
      }
    }
  } catch {
    // Not a URL; fall through.
  }
  return null;
}

export function watchUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`;
}

export interface TranscriptCue {
  startMs: number;
  text: string;
}

interface Json3Response {
  events?: Array<{
    tStartMs?: number;
    segs?: Array<{ utf8?: string }>;
  }>;
}

/** Parses YouTube's `fmt=json3` caption format into plain cues. */
export function parseJson3Cues(raw: string): TranscriptCue[] {
  const data = parseJson<Json3Response>(raw, "YouTube captions");
  const cues: TranscriptCue[] = [];

  for (const event of data.events ?? []) {
    if (!event.segs) continue;
    const text = event.segs
      .map((segment) => segment.utf8 ?? "")
      .join("")
      .replace(/\s+/g, " ")
      .trim();
    if (text) cues.push({ startMs: event.tStartMs ?? 0, text });
  }

  return cues;
}

export function formatTimestamp(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

/** Groups cues into ~30 second lines, each prefixed with its start time. */
export function formatTranscript(cues: TranscriptCue[]): string {
  const lines: string[] = [];
  let blockStart = -Infinity;
  let current: string[] = [];

  const flush = () => {
    if (current.length > 0) {
      lines.push(`[${formatTimestamp(blockStart)}] ${current.join(" ")}`);
      current = [];
    }
  };

  for (const cue of cues) {
    if (cue.startMs - blockStart >= TRANSCRIPT_BLOCK_MS) {
      flush();
      blockStart = cue.startMs;
    }
    current.push(cue.text);
  }
  flush();

  return lines.join("\n");
}

export interface CaptionCandidate {
  language: string;
  /** Automatically generated rather than written by a person. */
  auto: boolean;
  /** The auto track in the video's own spoken language (not a translation). */
  original: boolean;
  url: string;
}

/**
 * Chooses the best caption track. A requested language wins first, then the
 * video's own language, then human-written over auto-generated, and an
 * untranslated auto track over a machine-translated one.
 */
export function pickCaptionTrack(
  candidates: CaptionCandidate[],
  preferredLanguage?: string,
  videoLanguage?: string
): CaptionCandidate | null {
  const matches = (language: string, wanted?: string) =>
    Boolean(wanted) &&
    (language === wanted || language.startsWith(`${wanted}-`) || language.startsWith(`${wanted}.`));

  let best: CaptionCandidate | null = null;
  let bestScore = -Infinity;

  for (const candidate of candidates) {
    let score = 0;
    if (matches(candidate.language, preferredLanguage?.toLowerCase())) score += 100;
    else if (!preferredLanguage && matches(candidate.language, videoLanguage?.toLowerCase())) {
      score += 50;
    } else if (!preferredLanguage && candidate.language.startsWith("en")) score += 5;
    if (!candidate.auto) score += 10;
    else if (candidate.original) score += 8;

    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }

  return best;
}

/** Reads the JSON object assigned to `ytInitialPlayerResponse` in a watch page. */
export function extractPlayerResponse(html: string): Record<string, unknown> | null {
  const marker = "ytInitialPlayerResponse";
  const markerIndex = html.indexOf(marker);
  if (markerIndex === -1) return null;

  const start = html.indexOf("{", markerIndex);
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = start; index < html.length; index += 1) {
    const char = html[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(html.slice(start, index + 1)) as Record<string, unknown>;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function isYouTubeCaptionUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return (
      url.protocol === "https:" &&
      (url.hostname === "www.youtube.com" || url.hostname.endsWith(".youtube.com"))
    );
  } catch {
    return false;
  }
}

export function describeYtDlpFailure(stderr: string): ChannelBackendError {
  const text = stderr.toLowerCase();

  if (text.includes("sign in to confirm") || text.includes("not a bot")) {
    return new ChannelBackendError(
      "YouTube is showing this machine a bot check.",
      "blocked",
      { fix: "Set YTDLP_COOKIES_FILE to an exported cookies.txt from a signed-in browser." }
    );
  }
  if (
    /private video|video (is )?(unavailable|not available)|has been removed|no longer available|does not exist/.test(
      text
    )
  ) {
    return new ChannelBackendError("That video is unavailable or private.", "not_found", {
      fatal: true,
    });
  }
  if (text.includes("members-only") || text.includes("join this channel")) {
    return new ChannelBackendError("That video is members-only.", "blocked", { fatal: true });
  }
  if (text.includes("is not a valid url") || text.includes("unsupported url")) {
    return new ChannelBackendError("That link is not a YouTube video.", "invalid_target", {
      fatal: true,
    });
  }

  const tail = stderr.trim().split("\n").filter(Boolean).slice(-2).join(" ");
  return new ChannelBackendError(tail || "yt-dlp failed.", "failed", {
    fix: "Update yt-dlp: python -m pip install -U yt-dlp",
  });
}

function formatDuration(seconds: number | undefined): string | null {
  return typeof seconds === "number" && seconds > 0 ? formatTimestamp(seconds * 1000) : null;
}

interface VideoFacts {
  title: string;
  channel: string | null;
  durationSeconds?: number;
  views?: number;
  uploadDate?: string | null;
  description?: string | null;
  chapters?: Array<{ title: string; start: number }>;
}

function renderHeader(videoId: string, facts: VideoFacts, track: CaptionCandidate): string {
  const lines = [
    `Title: ${facts.title}`,
    facts.channel ? `Channel: ${facts.channel}` : null,
    formatDuration(facts.durationSeconds) ? `Duration: ${formatDuration(facts.durationSeconds)}` : null,
    typeof facts.views === "number" ? `Views: ${facts.views}` : null,
    facts.uploadDate ? `Published: ${facts.uploadDate}` : null,
    `URL: ${watchUrl(videoId)}`,
    `Transcript language: ${track.language}${track.auto ? " (auto-generated)" : ""}`,
  ].filter((line): line is string => Boolean(line));

  if (facts.chapters && facts.chapters.length > 0) {
    lines.push(
      "Chapters:",
      ...facts.chapters.map((chapter) => `  [${formatTimestamp(chapter.start * 1000)}] ${chapter.title}`)
    );
  }
  if (facts.description?.trim()) {
    lines.push("", "Description:", clip(facts.description, 1200));
  }
  return lines.join("\n");
}

async function downloadCues(track: CaptionCandidate, signal: AbortSignal): Promise<TranscriptCue[]> {
  if (!isYouTubeCaptionUrl(track.url)) {
    throw new ChannelBackendError("The caption link points outside YouTube.", "blocked");
  }
  const response = await fetchApi(track.url, { signal, timeoutMs: 20_000 });
  if (response.status !== 200 || !response.text.trim()) {
    throw new ChannelBackendError(
      "YouTube returned no caption data to this server.",
      "blocked",
      {
        fix: "Run Rearvy where yt-dlp is installed (desktop app or self-hosted), or use analyzeMedia to transcribe the audio.",
      }
    );
  }
  const cues = parseJson3Cues(response.text);
  if (cues.length === 0) {
    throw new ChannelBackendError("The caption track is empty.", "not_found");
  }
  return cues;
}

// ---------------------------------------------------------------------------
// yt-dlp backend
// ---------------------------------------------------------------------------

interface YtDlpFormat {
  ext?: string;
  url?: string;
}

interface YtDlpInfo {
  id?: string;
  title?: string;
  channel?: string;
  uploader?: string;
  duration?: number;
  view_count?: number;
  upload_date?: string;
  description?: string;
  language?: string;
  chapters?: Array<{ title?: string; start_time?: number }>;
  subtitles?: Record<string, YtDlpFormat[]>;
  automatic_captions?: Record<string, YtDlpFormat[]>;
}

export function collectYtDlpTracks(info: YtDlpInfo): CaptionCandidate[] {
  const candidates: CaptionCandidate[] = [];

  const add = (
    tracks: Record<string, YtDlpFormat[]> | undefined,
    auto: boolean
  ) => {
    for (const [language, formats] of Object.entries(tracks ?? {})) {
      const json3 = formats.find((format) => format.ext === "json3" && format.url);
      if (!json3?.url) continue;
      const original = auto && language.endsWith("-orig");
      candidates.push({
        language: original ? language.replace(/-orig$/, "") : language,
        auto,
        original,
        url: json3.url,
      });
    }
  };

  add(info.subtitles, false);
  add(info.automatic_captions, true);
  return candidates;
}

function formatUploadDate(value: string | undefined): string | null {
  return value && /^\d{8}$/.test(value)
    ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`
    : null;
}

async function resolveYtDlp(): Promise<{
  command: string[];
  baseArgs: string[];
  run: typeof import("@/lib/clips/runtime").runProcess;
}> {
  // Loaded lazily: the clip runtime is server-only and spawns processes.
  const [runtime, downloader] = await Promise.all([
    import("@/lib/clips/runtime"),
    import("@/lib/clips/downloader"),
  ]);
  const capability = await runtime.getClipRuntimeCapability();

  if (!capability.ytdlp) {
    throw new ChannelBackendError(
      runtime.IS_SERVERLESS
        ? "yt-dlp cannot run on the serverless deployment."
        : "yt-dlp is not installed on this machine.",
      "unavailable",
      { fix: "Install it with: python -m pip install -U yt-dlp" }
    );
  }

  return {
    command: capability.ytdlp,
    baseArgs: downloader.baseYtDlpArgs(),
    run: runtime.runProcess,
  };
}

async function runYtDlpJson<T>(
  args: string[],
  signal: AbortSignal
): Promise<T> {
  const { command, baseArgs, run } = await resolveYtDlp();
  const result = await run(command[0], [...command.slice(1), ...baseArgs, ...args], {
    timeoutMs: YTDLP_TIMEOUT_MS,
    maxOutputChars: YTDLP_MAX_OUTPUT_CHARS,
    signal,
  }).catch((error: unknown) => {
    throw new ChannelBackendError(
      error instanceof Error ? error.message : "yt-dlp failed.",
      "unavailable"
    );
  });

  if (result.code !== 0) throw describeYtDlpFailure(result.stderr);

  const json = result.stdout.trim().split("\n").find((line) => line.startsWith("{"));
  if (!json) throw new ChannelBackendError("yt-dlp returned no data.", "failed");
  return parseJson<T>(json, "yt-dlp");
}

async function ytDlpRead(request: ChannelRequest, signal: AbortSignal): Promise<ChannelPayload> {
  const videoId = parseVideoTarget(request.target);
  if (!videoId) {
    throw new ChannelBackendError(
      "That is not a YouTube video link or id.",
      "invalid_target",
      { fatal: true }
    );
  }

  const info = await runYtDlpJson<YtDlpInfo>(
    ["--dump-single-json", "--skip-download", watchUrl(videoId)],
    signal
  );

  const track = pickCaptionTrack(collectYtDlpTracks(info), request.language, info.language);
  if (!track) {
    throw new ChannelBackendError(
      "This video has no captions to read.",
      "not_found",
      { fix: "Use analyzeMedia to transcribe the audio instead." }
    );
  }

  const cues = await downloadCues(track, signal);
  const facts: VideoFacts = {
    title: info.title ?? videoId,
    channel: info.channel ?? info.uploader ?? null,
    durationSeconds: info.duration,
    views: info.view_count,
    uploadDate: formatUploadDate(info.upload_date),
    description: info.description,
    chapters: (info.chapters ?? [])
      .filter((chapter) => chapter.title && typeof chapter.start_time === "number")
      .map((chapter) => ({ title: chapter.title as string, start: chapter.start_time as number })),
  };

  return {
    title: facts.title,
    url: watchUrl(videoId),
    content: `${renderHeader(videoId, facts, track)}\n\nTranscript:\n${formatTranscript(cues)}`,
  };
}

interface YtDlpSearchInfo {
  entries?: Array<{
    id?: string;
    title?: string;
    channel?: string;
    uploader?: string;
    duration?: number;
    view_count?: number;
    description?: string;
  }>;
}

async function ytDlpSearch(request: ChannelRequest, signal: AbortSignal): Promise<ChannelPayload> {
  const query = request.target.replace(/\s+/g, " ").trim().slice(0, 200);
  if (!query) {
    throw new ChannelBackendError("A search query is required.", "invalid_target", { fatal: true });
  }

  // `ytsearchN:` is a fixed prefix, so the query can never be read as an option.
  const info = await runYtDlpJson<YtDlpSearchInfo>(
    [
      "--flat-playlist",
      "--dump-single-json",
      "--skip-download",
      `ytsearch${request.limit}:${query}`,
    ],
    signal
  );

  const items: ChannelItem[] = (info.entries ?? [])
    .filter((entry) => entry.id && BARE_VIDEO_ID.test(entry.id))
    .map((entry) => ({
      title: entry.title ?? entry.id ?? "Untitled video",
      url: watchUrl(entry.id as string),
      author: entry.channel ?? entry.uploader ?? null,
      snippet: entry.description ? clip(entry.description, 240) : null,
      meta: {
        durationSeconds: entry.duration ?? null,
        views: entry.view_count ?? null,
      },
    }));

  return { items };
}

const ytDlpBackend: ChannelBackend = {
  id: "yt-dlp",
  label: "yt-dlp",
  actions: ["read", "search"],
  async probe(): Promise<BackendHealth> {
    try {
      const { command } = await resolveYtDlp();
      return { status: "ready", detail: `Found ${command.join(" ")}.` };
    } catch (error) {
      if (error instanceof ChannelBackendError) {
        return { status: "unavailable", detail: error.message, fix: error.fix };
      }
      return { status: "unavailable", detail: "yt-dlp could not be located." };
    }
  },
  run(request, signal) {
    return request.action === "search" ? ytDlpSearch(request, signal) : ytDlpRead(request, signal);
  },
};

// ---------------------------------------------------------------------------
// Caption-track backend (no binaries; works on serverless when YouTube allows it)
// ---------------------------------------------------------------------------

interface PlayerCaptionTrack {
  baseUrl?: string;
  languageCode?: string;
  kind?: string;
}

function readString(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

async function captionTrackRead(
  request: ChannelRequest,
  signal: AbortSignal
): Promise<ChannelPayload> {
  const videoId = parseVideoTarget(request.target);
  if (!videoId) {
    throw new ChannelBackendError(
      "That is not a YouTube video link or id.",
      "invalid_target",
      { fatal: true }
    );
  }

  const page = await fetchApi(`${watchUrl(videoId)}&hl=en`, {
    signal,
    headers: {
      "Accept-Language": "en-US,en;q=0.9",
      Cookie: "CONSENT=YES+1",
    },
  });
  if (page.status === 404) {
    throw new ChannelBackendError("That video does not exist.", "not_found", { fatal: true });
  }

  const player = extractPlayerResponse(page.text);
  if (!player) {
    throw new ChannelBackendError(
      "YouTube did not return a readable video page to this server.",
      "blocked"
    );
  }

  const playability = asRecord(player.playabilityStatus);
  const details = asRecord(player.videoDetails);
  if (playability.status && playability.status !== "OK") {
    const reason = readString(playability.reason) ?? "This video cannot be played.";
    throw new ChannelBackendError(reason, /unavailable|private/i.test(reason) ? "not_found" : "blocked", {
      fatal: /unavailable|private/i.test(reason),
    });
  }

  const renderer = asRecord(asRecord(player.captions).playerCaptionsTracklistRenderer);
  const rawTracks = Array.isArray(renderer.captionTracks)
    ? (renderer.captionTracks as PlayerCaptionTrack[])
    : [];

  const candidates: CaptionCandidate[] = rawTracks
    .filter((track): track is Required<Pick<PlayerCaptionTrack, "baseUrl" | "languageCode">> & PlayerCaptionTrack =>
      Boolean(track.baseUrl && track.languageCode)
    )
    .map((track) => ({
      language: track.languageCode,
      auto: track.kind === "asr",
      original: track.kind === "asr",
      url: `${track.baseUrl}${track.baseUrl.includes("?") ? "&" : "?"}fmt=json3`,
    }));

  const track = pickCaptionTrack(candidates, request.language);
  if (!track) {
    throw new ChannelBackendError(
      "This video has no captions to read.",
      "not_found",
      { fix: "Use analyzeMedia to transcribe the audio instead." }
    );
  }

  const cues = await downloadCues(track, signal);
  const facts: VideoFacts = {
    title: readString(details.title) ?? videoId,
    channel: readString(details.author),
    durationSeconds: Number(details.lengthSeconds) || undefined,
    views: Number(details.viewCount) || undefined,
    description: readString(details.shortDescription),
  };

  return {
    title: facts.title,
    url: watchUrl(videoId),
    content: `${renderHeader(videoId, facts, track)}\n\nTranscript:\n${formatTranscript(cues)}`,
  };
}

const captionTrackBackend: ChannelBackend = {
  id: "caption-tracks",
  label: "YouTube caption tracks",
  actions: ["read"],
  async probe() {
    return {
      status: "ready",
      detail:
        "Reads the public caption track directly. YouTube may refuse this from datacenter networks.",
    };
  },
  run: captionTrackRead,
};

// ---------------------------------------------------------------------------
// Web-search fallback for finding videos
// ---------------------------------------------------------------------------

const webSearchBackend: ChannelBackend = {
  id: "web-search",
  label: "Web search (site:youtube.com)",
  actions: ["search"],
  async probe() {
    return { status: "ready", detail: "Uses the standard web search." };
  },
  async run(request) {
    const query = request.target.replace(/\s+/g, " ").trim().slice(0, 200);
    const result = await performWebSearch(`${query} site:youtube.com/watch`, request.limit);

    const items: ChannelItem[] = [];
    for (const hit of result.results) {
      const videoId = parseVideoTarget(hit.url);
      if (!videoId) continue;
      items.push({
        title: hit.title,
        url: watchUrl(videoId),
        snippet: hit.snippet || null,
      });
    }

    if (items.length === 0) {
      log.info("YouTube web-search fallback found no videos");
      throw new ChannelBackendError("The web search found no YouTube videos.", "not_found");
    }
    return { items };
  },
};

export const youtubeBackends: readonly ChannelBackend[] = [
  ytDlpBackend,
  captionTrackBackend,
  webSearchBackend,
];
