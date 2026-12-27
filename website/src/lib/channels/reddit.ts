import { performWebPageFetch, performWebSearch, decodeHtmlEntities } from "@/lib/ai/tools/web";

import { clip, fetchApi, parseJson } from "./http";
import {
  ChannelBackendError,
  type BackendHealth,
  type ChannelBackend,
  type ChannelItem,
  type ChannelPayload,
  type ChannelRequest,
} from "./types";

const OAUTH_API = "https://oauth.reddit.com";
const TOKEN_URL = "https://www.reddit.com/api/v1/access_token";
const SETUP_FIX =
  "Create a Reddit app at reddit.com/prefs/apps and set REDDIT_CLIENT_ID and REDDIT_CLIENT_SECRET (optionally REDDIT_USER_AGENT).";
const SUBREDDIT = /^[A-Za-z0-9_]{2,21}$/;
const SORTS = new Set(["hot", "new", "top", "rising", "best", "controversial"]);

export type RedditTarget =
  | { kind: "post"; id: string }
  | { kind: "subreddit"; name: string; sort: string };

/** Accepts a reddit.com / redd.it link, `r/name`, or a bare subreddit name. */
export function parseRedditTarget(target: string): RedditTarget | null {
  const trimmed = target.trim();

  let segments: string[];
  try {
    const url = new URL(trimmed);
    const host = url.hostname.toLowerCase().replace(/^(www|old|new|np|m)\./, "");
    if (host === "redd.it") {
      const id = url.pathname.split("/").filter(Boolean)[0];
      return id && /^[a-z0-9]{5,10}$/i.test(id) ? { kind: "post", id: id.toLowerCase() } : null;
    }
    if (host !== "reddit.com") return null;
    segments = url.pathname.split("/").filter(Boolean);
  } catch {
    segments = trimmed.replace(/^\/+/, "").split("/").filter(Boolean);
    if (segments.length === 1 && SUBREDDIT.test(segments[0])) segments = ["r", segments[0]];
  }

  const commentsAt = segments.indexOf("comments");
  if (commentsAt !== -1 && /^[a-z0-9]{5,10}$/i.test(segments[commentsAt + 1] ?? "")) {
    return { kind: "post", id: segments[commentsAt + 1].toLowerCase() };
  }

  if (segments[0]?.toLowerCase() === "r" && SUBREDDIT.test(segments[1] ?? "")) {
    const sort = (segments[2] ?? "hot").toLowerCase();
    return { kind: "subreddit", name: segments[1], sort: SORTS.has(sort) ? sort : "hot" };
  }

  return null;
}

// ---------------------------------------------------------------------------
// OAuth (application-only access)
// ---------------------------------------------------------------------------

let cachedToken: { value: string; expiresAt: number } | null = null;

function credentials(): { id: string; secret: string } | null {
  const id = process.env.REDDIT_CLIENT_ID?.trim();
  const secret = process.env.REDDIT_CLIENT_SECRET?.trim();
  return id && secret ? { id, secret } : null;
}

function userAgent(): string {
  return process.env.REDDIT_USER_AGENT?.trim() || "RearvyChannels/1.0";
}

async function accessToken(signal: AbortSignal): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.value;

  const creds = credentials();
  if (!creds) {
    throw new ChannelBackendError(
      "Reddit API credentials are not configured.",
      "needs_setup",
      { fix: SETUP_FIX }
    );
  }

  const response = await fetchApi(TOKEN_URL, {
    method: "POST",
    signal,
    headers: {
      Authorization: `Basic ${Buffer.from(`${creds.id}:${creds.secret}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": userAgent(),
    },
    body: "grant_type=client_credentials",
  });

  const token = response.status === 200
    ? parseJson<{ access_token?: string; expires_in?: number }>(response.text, "Reddit")
    : null;
  if (!token?.access_token) {
    throw new ChannelBackendError(
      response.status === 401
        ? "Reddit rejected the configured client id and secret."
        : `Reddit did not issue an access token (status ${response.status}).`,
      response.status === 401 ? "needs_setup" : "unavailable",
      { fix: SETUP_FIX }
    );
  }

  cachedToken = {
    value: token.access_token,
    expiresAt: Date.now() + (token.expires_in ?? 3600) * 1000,
  };
  return cachedToken.value;
}

async function redditGet<T>(path: string, signal: AbortSignal): Promise<T> {
  const token = await accessToken(signal);
  const response = await fetchApi(`${OAUTH_API}${path}`, {
    signal,
    headers: { Authorization: `Bearer ${token}`, "User-Agent": userAgent() },
  });

  if (response.status === 401) cachedToken = null;
  if (response.status === 404) {
    throw new ChannelBackendError("Reddit could not find that.", "not_found", { fatal: true });
  }
  if (response.status === 403) {
    throw new ChannelBackendError(
      "That community is private or quarantined.",
      "blocked",
      { fatal: true }
    );
  }
  if (response.status === 429) {
    throw new ChannelBackendError("Reddit's rate limit was reached.", "rate_limited", {
      fatal: true,
    });
  }
  if (response.status !== 200) {
    throw new ChannelBackendError(`Reddit returned status ${response.status}.`, "failed");
  }
  return parseJson<T>(response.text, "Reddit");
}

// ---------------------------------------------------------------------------
// Response shapes
// ---------------------------------------------------------------------------

interface RedditPost {
  id: string;
  title: string;
  author?: string;
  subreddit_name_prefixed?: string;
  selftext?: string;
  url?: string;
  permalink?: string;
  score?: number;
  num_comments?: number;
  created_utc?: number;
  over_18?: boolean;
  link_flair_text?: string | null;
}

interface RedditComment {
  author?: string;
  body?: string;
  score?: number;
  depth?: number;
  replies?: RedditListing<RedditComment> | "";
}

interface RedditListing<T> {
  data: { children: Array<{ kind: string; data: T }> };
}

const permalinkUrl = (permalink: string | undefined) =>
  permalink ? `https://www.reddit.com${permalink}` : null;

const isoFromUtc = (seconds: number | undefined) =>
  typeof seconds === "number" ? new Date(seconds * 1000).toISOString() : null;

function postToItem(post: RedditPost): ChannelItem {
  return {
    title: decodeHtmlEntities(post.title),
    url: permalinkUrl(post.permalink),
    author: post.author ?? null,
    publishedAt: isoFromUtc(post.created_utc),
    snippet: post.selftext ? clip(post.selftext.replace(/\s+/g, " "), 240) : null,
    meta: {
      subreddit: post.subreddit_name_prefixed ?? null,
      score: post.score ?? null,
      comments: post.num_comments ?? null,
      nsfw: Boolean(post.over_18),
    },
  };
}

/** Flattens a comment tree depth-first, keeping the best-scored branches the API returned first. */
export function flattenComments(
  listing: RedditListing<RedditComment> | "" | undefined,
  maxDepth: number,
  budget: { remaining: number },
  depth = 0
): string[] {
  if (!listing || depth > maxDepth) return [];

  const lines: string[] = [];
  for (const child of listing.data.children) {
    if (budget.remaining <= 0) break;
    if (child.kind !== "t1" || !child.data.body) continue;

    budget.remaining -= 1;
    const indent = "  ".repeat(depth);
    lines.push(
      `${indent}— u/${child.data.author ?? "deleted"} (${child.data.score ?? 0} points): ${clip(
        child.data.body.replace(/\s+/g, " "),
        900
      )}`
    );
    lines.push(...flattenComments(child.data.replies, maxDepth, budget, depth + 1));
  }
  return lines;
}

// ---------------------------------------------------------------------------
// Backends
// ---------------------------------------------------------------------------

async function readPost(id: string, limit: number, signal: AbortSignal): Promise<ChannelPayload> {
  const [postListing, commentListing] = await redditGet<
    [RedditListing<RedditPost>, RedditListing<RedditComment>]
  >(`/comments/${id}?limit=${Math.min(limit * 3, 100)}&depth=3&sort=top&raw_json=1`, signal);

  const post = postListing.data.children[0]?.data;
  if (!post) throw new ChannelBackendError("Reddit could not find that post.", "not_found", { fatal: true });

  const comments = flattenComments(commentListing, 2, { remaining: limit * 3 });
  const header = [
    `${post.subreddit_name_prefixed ?? "Reddit"} · u/${post.author ?? "deleted"} · ${post.score ?? 0} points · ${post.num_comments ?? 0} comments`,
    post.link_flair_text ? `Flair: ${post.link_flair_text}` : null,
    post.url && !post.url.includes(post.permalink ?? "\u0000") ? `Link: ${post.url}` : null,
  ].filter((line): line is string => Boolean(line));

  return {
    title: decodeHtmlEntities(post.title),
    url: permalinkUrl(post.permalink),
    content: [
      header.join("\n"),
      "",
      post.selftext?.trim() || "(link post, no text)",
      ...(comments.length ? ["", "Top comments:", ...comments] : []),
    ].join("\n"),
  };
}

async function readSubreddit(
  name: string,
  sort: string,
  limit: number,
  signal: AbortSignal
): Promise<ChannelPayload> {
  const listing = await redditGet<RedditListing<RedditPost>>(
    `/r/${name}/${sort}?limit=${limit}&raw_json=1`,
    signal
  );
  return {
    title: `r/${name} (${sort})`,
    url: `https://www.reddit.com/r/${name}/${sort}/`,
    items: listing.data.children.filter((child) => child.kind === "t3").map((child) => postToItem(child.data)),
  };
}

async function searchPosts(request: ChannelRequest, signal: AbortSignal): Promise<ChannelPayload> {
  const query = request.target.replace(/\s+/g, " ").trim().slice(0, 300);
  if (!query) throw new ChannelBackendError("A search query is required.", "invalid_target", { fatal: true });

  const listing = await redditGet<RedditListing<RedditPost>>(
    `/search?q=${encodeURIComponent(query)}&limit=${request.limit}&sort=relevance&raw_json=1`,
    signal
  );
  return {
    items: listing.data.children.filter((child) => child.kind === "t3").map((child) => postToItem(child.data)),
  };
}

const redditOauthBackend: ChannelBackend = {
  id: "reddit-api",
  label: "Reddit API (app credentials)",
  actions: ["read", "search"],
  async probe(): Promise<BackendHealth> {
    if (!credentials()) {
      return {
        status: "needs_setup",
        detail: "REDDIT_CLIENT_ID and REDDIT_CLIENT_SECRET are not set.",
        fix: SETUP_FIX,
      };
    }
    try {
      await accessToken(AbortSignal.timeout(6_000));
      return { status: "ready", detail: "Credentials accepted by Reddit." };
    } catch (error) {
      return {
        status: "unavailable",
        detail: error instanceof Error ? error.message : "Reddit could not be reached.",
        fix: error instanceof ChannelBackendError ? error.fix : undefined,
      };
    }
  },
  async run(request, signal) {
    if (request.action === "search") return searchPosts(request, signal);

    const target = parseRedditTarget(request.target);
    if (!target) {
      throw new ChannelBackendError(
        "Use a reddit.com post link, a subreddit like r/startups, or search.",
        "invalid_target",
        { fatal: true }
      );
    }
    return target.kind === "post"
      ? readPost(target.id, request.limit, signal)
      : readSubreddit(target.name, target.sort, request.limit, signal);
  },
};

/**
 * Reddit blocks most anonymous datacenter traffic, so without credentials this
 * is best-effort: the search engine for discovery, the page reader for a link.
 */
const redditPublicBackend: ChannelBackend = {
  id: "public-web",
  label: "Public web (best effort)",
  actions: ["read", "search"],
  async probe() {
    return {
      status: "ready",
      detail: "Best effort only: Reddit blocks most anonymous server traffic.",
    };
  },
  async run(request) {
    if (request.action === "search") {
      const query = request.target.replace(/\s+/g, " ").trim().slice(0, 200);
      const result = await performWebSearch(`${query} site:reddit.com`, request.limit);
      const items = result.results
        .filter((hit) => /(^|\.)reddit\.com$/i.test(new URL(hit.url).hostname))
        .map<ChannelItem>((hit) => ({ title: hit.title, url: hit.url, snippet: hit.snippet || null }));
      if (items.length === 0) {
        throw new ChannelBackendError("The web search found no Reddit results.", "not_found");
      }
      return { items };
    }

    const target = parseRedditTarget(request.target);
    if (!target) {
      throw new ChannelBackendError("That is not a Reddit link.", "invalid_target", { fatal: true });
    }
    const url =
      target.kind === "post"
        ? `https://www.reddit.com/comments/${target.id}/`
        : `https://www.reddit.com/r/${target.name}/${target.sort}/`;
    const page = await performWebPageFetch(url, request.maxChars + request.offset);
    if (!page.ok || !page.content.trim()) {
      throw new ChannelBackendError(page.message || "Reddit could not be read.", "blocked", {
        fix: SETUP_FIX,
      });
    }
    return { title: page.title, url: page.url, content: page.content };
  },
};

export const redditBackends: readonly ChannelBackend[] = [redditOauthBackend, redditPublicBackend];
