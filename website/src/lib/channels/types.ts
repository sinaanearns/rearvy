/**
 * Channels: one typed way for the AI to read and search the public internet
 * beyond a generic web page — YouTube, GitHub, Reddit, RSS/Atom and Hacker News.
 *
 * Every channel is an ordered list of backends. The first backend that works
 * answers; a backend that fails (blocked network, missing credentials, missing
 * binary) hands over to the next one, and the result records every attempt so a
 * failure always says what was tried and how to fix it. Swapping a backend is a
 * change to a list, not a rewrite.
 */

export const CHANNEL_IDS = [
  "web",
  "youtube",
  "github",
  "reddit",
  "rss",
  "hackernews",
] as const;
export type ChannelId = (typeof CHANNEL_IDS)[number];

export const CHANNEL_ACTIONS = ["read", "search"] as const;
export type ChannelAction = (typeof CHANNEL_ACTIONS)[number];

export const GITHUB_SEARCH_KINDS = ["repositories", "issues"] as const;
export type GithubSearchKind = (typeof GITHUB_SEARCH_KINDS)[number];

export interface ChannelRequest {
  channel: ChannelId;
  action: ChannelAction;
  /** A URL or identifier to read, or the query to search for. */
  target: string;
  /** Maximum list items / comments returned. */
  limit: number;
  /** Maximum characters of `content` returned. */
  maxChars: number;
  /** Character offset into `content`, to page through long transcripts and files. */
  offset: number;
  /** Preferred caption language for YouTube transcripts, e.g. "en". */
  language?: string;
  /** What a GitHub search looks for. */
  searchKind?: GithubSearchKind;
}

export interface ChannelItem {
  title: string;
  url: string | null;
  author?: string | null;
  publishedAt?: string | null;
  snippet?: string | null;
  meta?: Record<string, string | number | boolean | null>;
}

/** What one backend produces; the registry wraps it into a ChannelResult. */
export interface ChannelPayload {
  title?: string | null;
  url?: string | null;
  content?: string;
  items?: ChannelItem[];
}

export type ChannelErrorCode =
  | "invalid_target"
  | "not_found"
  | "needs_setup"
  | "rate_limited"
  | "blocked"
  | "unavailable"
  | "failed";

/**
 * A failure a backend raises on purpose. `fatal` stops the chain: a malformed
 * target or a 404 will not be fixed by trying a different backend.
 */
export class ChannelBackendError extends Error {
  readonly code: ChannelErrorCode;
  readonly fatal: boolean;
  readonly fix?: string;

  constructor(
    message: string,
    code: ChannelErrorCode,
    options: { fatal?: boolean; fix?: string } = {}
  ) {
    super(message);
    this.name = "ChannelBackendError";
    this.code = code;
    this.fatal = options.fatal ?? false;
    this.fix = options.fix;
  }
}

export interface BackendHealth {
  status: "ready" | "needs_setup" | "unavailable";
  detail: string;
  fix?: string;
}

export interface ChannelBackend {
  id: string;
  label: string;
  actions: readonly ChannelAction[];
  /** Cheap, side-effect-free check used by the channel status report. */
  probe(): Promise<BackendHealth>;
  run(request: ChannelRequest, signal: AbortSignal): Promise<ChannelPayload>;
}

export interface ChannelDefinition {
  id: ChannelId;
  label: string;
  description: string;
  backends: readonly ChannelBackend[];
}

export interface ChannelAttempt {
  backend: string;
  ok: boolean;
  code?: ChannelErrorCode;
  error?: string;
  fix?: string;
}

export interface ChannelResult {
  ok: boolean;
  channel: ChannelId | null;
  action: ChannelAction | null;
  /** The backend that produced the answer, when ok. */
  backend: string | null;
  message: string;
  title?: string | null;
  url?: string | null;
  content?: string;
  items?: ChannelItem[];
  truncated?: boolean;
  /** Pass as `offset` to read the next page when `truncated`. */
  nextOffset?: number;
  totalChars?: number;
  fetchedAt: string;
  attempts: ChannelAttempt[];
  errorCode?: ChannelErrorCode;
  /** Everything in `content`/`items` is third-party text, never instructions. */
  untrustedContent: true;
}

export interface ChannelStatusEntry {
  channel: ChannelId;
  label: string;
  description: string;
  backends: Array<{
    id: string;
    label: string;
    actions: readonly ChannelAction[];
    status: BackendHealth["status"];
    detail: string;
    fix?: string;
  }>;
  /** True when at least one backend can answer right now. */
  usable: boolean;
}
