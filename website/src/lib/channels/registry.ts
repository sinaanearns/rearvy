import { createServerLogger } from "@/lib/server-logger";

import { githubBackends } from "./github";
import { hackerNewsBackends } from "./hackernews";
import { redditBackends } from "./reddit";
import { rssBackends } from "./rss";
import {
  CHANNEL_IDS,
  ChannelBackendError,
  type BackendHealth,
  type ChannelAction,
  type ChannelAttempt,
  type ChannelDefinition,
  type ChannelId,
  type ChannelPayload,
  type ChannelRequest,
  type ChannelResult,
  type ChannelStatusEntry,
  type GithubSearchKind,
} from "./types";
import { webBackends } from "./web";
import { youtubeBackends } from "./youtube";

const log = createServerLogger("Channels");

export const DEFAULT_LIMIT = 10;
export const MAX_LIMIT = 25;
export const DEFAULT_MAX_CHARS = 8_000;
export const MAX_MAX_CHARS = 20_000;

const BACKEND_TIMEOUT_MS = 45_000;
const PROBE_TIMEOUT_MS = 8_000;

/**
 * Every channel is an ordered list: the first backend that can answer wins and
 * the rest are fallbacks. Reordering this list is how a broken route is retired.
 */
export const CHANNELS: readonly ChannelDefinition[] = [
  {
    id: "web",
    label: "Web",
    description: "Any public web page, and general web search.",
    backends: webBackends,
  },
  {
    id: "youtube",
    label: "YouTube",
    description: "Video transcripts with timestamps, and video search.",
    backends: youtubeBackends,
  },
  {
    id: "github",
    label: "GitHub",
    description: "Public repositories, READMEs, issues, pull requests and files; repository and issue search.",
    backends: githubBackends,
  },
  {
    id: "reddit",
    label: "Reddit",
    description: "Posts with comments, subreddit listings and search.",
    backends: redditBackends,
  },
  {
    id: "rss",
    label: "RSS / Atom",
    description: "Latest entries of any feed, or of a site that advertises one.",
    backends: rssBackends,
  },
  {
    id: "hackernews",
    label: "Hacker News",
    description: "The front page, stories with comments, and search.",
    backends: hackerNewsBackends,
  },
];

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

function parseUrl(target: string): URL | null {
  try {
    const url = new URL(target.trim());
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

const bareHost = (hostname: string) => hostname.toLowerCase().replace(/^(www|m|old|new|np)\./, "");

/** Which channel a link belongs to, or null when the target is not a link. */
export function detectChannel(target: string): ChannelId | null {
  const url = parseUrl(target);
  // `r/name` is unambiguous enough to route without a link.
  if (!url) return /^\/?r\/[A-Za-z0-9_]{2,21}(\/\w+)?\/?$/.test(target.trim()) ? "reddit" : null;

  const host = bareHost(url.hostname);
  if (host === "youtube.com" || host === "youtu.be" || host === "youtube-nocookie.com") return "youtube";
  if (host === "github.com") return "github";
  if (host === "reddit.com" || host === "redd.it") return "reddit";
  if (host === "news.ycombinator.com") return "hackernews";

  const looksLikeFeed =
    /\.(rss|atom|xml)$/i.test(url.pathname) ||
    /(^|\/)(feed|feeds|rss|atom)(\/|$)/i.test(url.pathname) ||
    /^(rss|atom|feed)$/i.test(url.searchParams.get("format") ?? "") ||
    url.searchParams.has("feed");
  return looksLikeFeed ? "rss" : "web";
}

/** A link is read; a bare phrase is a search — except for the unambiguous shorthands. */
export function inferAction(channel: ChannelId, target: string): ChannelAction {
  const trimmed = target.trim();
  if (parseUrl(trimmed)) return "read";

  switch (channel) {
    case "rss":
      return "read";
    case "hackernews":
      return /^(front[_ ]?page|top)$/i.test(trimmed) ? "read" : "search";
    case "github":
      return /^[\w.-]+\/[\w.-]+$/.test(trimmed) ? "read" : "search";
    case "reddit":
      return /^\/?r\/[A-Za-z0-9_]{2,21}(\/\w+)?\/?$/.test(trimmed) ? "read" : "search";
    default:
      return "search";
  }
}

export interface ChannelInput {
  target: string;
  channel?: ChannelId;
  action?: ChannelAction;
  limit?: number;
  maxChars?: number;
  offset?: number;
  language?: string;
  searchKind?: GithubSearchKind;
}

function clamp(value: number | undefined, fallback: number, min: number, max: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, Math.trunc(value as number))) : fallback;
}

export function normalizeChannelRequest(input: ChannelInput): ChannelRequest {
  const target = input.target?.trim() ?? "";
  if (!target) {
    throw new ChannelBackendError("A link or search query is required.", "invalid_target", { fatal: true });
  }

  const channel = input.channel ?? detectChannel(target);
  if (!channel || !CHANNEL_IDS.includes(channel)) {
    throw new ChannelBackendError(
      "Say which channel to use (youtube, github, reddit, rss, hackernews or web), or pass a full link.",
      "invalid_target",
      { fatal: true }
    );
  }

  return {
    channel,
    action: input.action ?? inferAction(channel, target),
    target,
    limit: clamp(input.limit, DEFAULT_LIMIT, 1, MAX_LIMIT),
    maxChars: clamp(input.maxChars, DEFAULT_MAX_CHARS, 500, MAX_MAX_CHARS),
    offset: clamp(input.offset, 0, 0, 5_000_000),
    language: input.language?.trim().toLowerCase() || undefined,
    searchKind: input.searchKind,
  };
}

// ---------------------------------------------------------------------------
// Execution
// ---------------------------------------------------------------------------

export interface RunOptions {
  channels?: readonly ChannelDefinition[];
  backendTimeoutMs?: number;
  signal?: AbortSignal;
}

function toBackendError(error: unknown): ChannelBackendError {
  if (error instanceof ChannelBackendError) return error;
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return new ChannelBackendError("The source took too long to respond.", "unavailable");
  }
  return new ChannelBackendError(
    error instanceof Error ? error.message : "The source could not be read.",
    "failed"
  );
}

function failure(
  request: Partial<Pick<ChannelRequest, "channel" | "action">>,
  message: string,
  errorCode: ChannelBackendError["code"],
  attempts: ChannelAttempt[]
): ChannelResult {
  return {
    ok: false,
    channel: request.channel ?? null,
    action: request.action ?? null,
    backend: null,
    message,
    fetchedAt: new Date().toISOString(),
    attempts,
    errorCode,
    untrustedContent: true,
  };
}

function paginate(payload: ChannelPayload, request: ChannelRequest) {
  const content = payload.content ?? "";
  const start = Math.min(request.offset, content.length);
  const end = start + request.maxChars;
  const truncated = end < content.length;

  return {
    content: payload.content === undefined ? undefined : content.slice(start, end),
    items: payload.items?.slice(0, request.limit),
    truncated: payload.content === undefined ? undefined : truncated,
    nextOffset: truncated ? end : undefined,
    totalChars: payload.content === undefined ? undefined : content.length,
  };
}

export async function runChannel(
  input: ChannelInput,
  options: RunOptions = {}
): Promise<ChannelResult> {
  let request: ChannelRequest;
  try {
    request = normalizeChannelRequest(input);
  } catch (error) {
    const backendError = toBackendError(error);
    return failure({}, backendError.message, backendError.code, []);
  }

  const definition = (options.channels ?? CHANNELS).find((channel) => channel.id === request.channel);
  const backends = definition?.backends.filter((backend) => backend.actions.includes(request.action)) ?? [];
  if (!definition || backends.length === 0) {
    return failure(
      request,
      `${definition?.label ?? request.channel} does not support "${request.action}".`,
      "invalid_target",
      []
    );
  }

  const attempts: ChannelAttempt[] = [];
  const timeoutMs = options.backendTimeoutMs ?? BACKEND_TIMEOUT_MS;
  const started = Date.now();
  let last: ChannelBackendError | null = null;

  for (const backend of backends) {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;

    try {
      const payload = await backend.run(request, signal);
      attempts.push({ backend: backend.id, ok: true });

      log.info("Channel request served", {
        channel: request.channel,
        action: request.action,
        backend: backend.id,
        attempts: attempts.length,
        durationMs: Date.now() - started,
      });

      const page = paginate(payload, request);
      return {
        ok: true,
        channel: request.channel,
        action: request.action,
        backend: backend.id,
        message: `${request.action === "search" ? "Searched" : "Read"} ${definition.label}${
          payload.title ? `: ${payload.title}` : ""
        } (via ${backend.label}).`,
        title: payload.title ?? null,
        url: payload.url ?? null,
        ...page,
        fetchedAt: new Date().toISOString(),
        attempts,
        untrustedContent: true,
      };
    } catch (error) {
      if (options.signal?.aborted) throw error;

      const backendError = toBackendError(error);
      last = backendError;
      attempts.push({
        backend: backend.id,
        ok: false,
        code: backendError.code,
        error: backendError.message,
        fix: backendError.fix,
      });
      log.warn("Channel backend failed", {
        channel: request.channel,
        backend: backend.id,
        code: backendError.code,
      });

      if (backendError.fatal) break;
    }
  }

  const fixes = [...new Set(attempts.map((attempt) => attempt.fix).filter(Boolean))];
  const detail = attempts.map((attempt) => `${attempt.backend}: ${attempt.error}`).join(" | ");
  return failure(
    request,
    `Could not ${request.action} ${definition.label}. ${detail}${fixes.length ? ` Fix: ${fixes.join(" ")}` : ""}`,
    last?.code ?? "failed",
    attempts
  );
}

// ---------------------------------------------------------------------------
// Status ("doctor")
// ---------------------------------------------------------------------------

async function probeWithTimeout(probe: () => Promise<BackendHealth>): Promise<BackendHealth> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      probe(),
      new Promise<BackendHealth>((resolve) => {
        timer = setTimeout(
          () => resolve({ status: "unavailable", detail: "The check timed out." }),
          PROBE_TIMEOUT_MS
        );
      }),
    ]);
  } catch (error) {
    return {
      status: "unavailable",
      detail: error instanceof Error ? error.message : "The check failed.",
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Probes every backend of every channel, so a failure can be explained and fixed. */
export async function getChannelStatus(
  channels: readonly ChannelDefinition[] = CHANNELS
): Promise<ChannelStatusEntry[]> {
  return Promise.all(
    channels.map(async (channel) => {
      const backends = await Promise.all(
        channel.backends.map(async (backend) => {
          const health = await probeWithTimeout(() => backend.probe());
          return {
            id: backend.id,
            label: backend.label,
            actions: backend.actions,
            ...health,
          };
        })
      );

      return {
        channel: channel.id,
        label: channel.label,
        description: channel.description,
        backends,
        usable: backends.some((backend) => backend.status === "ready"),
      };
    })
  );
}
