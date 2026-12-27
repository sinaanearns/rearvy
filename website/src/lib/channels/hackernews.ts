import { decodeHtmlEntities, normalizeWhitespace, stripTags } from "@/lib/ai/tools/web";

import { clip, fetchApi, parseJson } from "./http";
import {
  ChannelBackendError,
  type BackendHealth,
  type ChannelBackend,
  type ChannelItem,
  type ChannelPayload,
  type ChannelRequest,
} from "./types";

const API = "https://hn.algolia.com/api/v1";
const FRONT_PAGE = new Set(["", "front_page", "frontpage", "front page", "top", "home"]);

export type HackerNewsTarget = { kind: "front_page" } | { kind: "item"; id: number };

/** Accepts a news.ycombinator.com item link, a bare item id, or `front_page`. */
export function parseHackerNewsTarget(target: string): HackerNewsTarget | null {
  const trimmed = target.trim().toLowerCase();
  if (FRONT_PAGE.has(trimmed)) return { kind: "front_page" };
  if (/^\d{1,10}$/.test(trimmed)) return { kind: "item", id: Number(trimmed) };

  try {
    const url = new URL(target.trim());
    if (url.hostname.toLowerCase() === "news.ycombinator.com") {
      if (url.pathname === "/" || url.pathname === "/news") return { kind: "front_page" };
      const id = url.searchParams.get("id");
      if (url.pathname === "/item" && id && /^\d{1,10}$/.test(id)) {
        return { kind: "item", id: Number(id) };
      }
    }
  } catch {
    // Not a URL.
  }
  return null;
}

const discussionUrl = (id: number | string) => `https://news.ycombinator.com/item?id=${id}`;

/** HN comment bodies are HTML fragments; reduce them to plain text. */
export function commentText(html: string | null | undefined): string {
  if (!html) return "";
  return normalizeWhitespace(
    stripTags(decodeHtmlEntities(html.replace(/<p>/gi, "\n\n").replace(/<br\s*\/?>/gi, "\n")))
  );
}

interface Hit {
  objectID: string;
  title?: string | null;
  url?: string | null;
  author?: string | null;
  points?: number | null;
  num_comments?: number | null;
  created_at?: string | null;
  story_text?: string | null;
}

interface ItemNode {
  id: number;
  type?: string;
  title?: string | null;
  url?: string | null;
  author?: string | null;
  points?: number | null;
  created_at?: string | null;
  text?: string | null;
  children?: ItemNode[];
}

function hitToItem(hit: Hit): ChannelItem {
  return {
    title: hit.title ?? "(untitled)",
    url: hit.url || discussionUrl(hit.objectID),
    author: hit.author ?? null,
    publishedAt: hit.created_at ?? null,
    snippet: commentText(hit.story_text) ? clip(commentText(hit.story_text), 240) : null,
    meta: {
      points: hit.points ?? null,
      comments: hit.num_comments ?? null,
      discussion: discussionUrl(hit.objectID),
    },
  };
}

async function getJson<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetchApi(`${API}${path}`, { signal });
  if (response.status === 404) {
    throw new ChannelBackendError("Hacker News has no item with that id.", "not_found", { fatal: true });
  }
  if (response.status === 429) {
    throw new ChannelBackendError("Hacker News search is rate limited.", "rate_limited");
  }
  if (response.status !== 200) {
    throw new ChannelBackendError(`Hacker News search returned status ${response.status}.`, "failed");
  }
  return parseJson<T>(response.text, "Hacker News");
}

function flattenComments(
  nodes: ItemNode[] | undefined,
  maxDepth: number,
  budget: { remaining: number },
  depth = 0
): string[] {
  if (!nodes || depth > maxDepth) return [];

  const lines: string[] = [];
  for (const node of nodes) {
    if (budget.remaining <= 0) break;
    const text = commentText(node.text);
    if (!text) continue;

    budget.remaining -= 1;
    lines.push(`${"  ".repeat(depth)}— ${node.author ?? "unknown"}: ${clip(text, 900)}`);
    lines.push(...flattenComments(node.children, maxDepth, budget, depth + 1));
  }
  return lines;
}

async function readItem(id: number, limit: number, signal: AbortSignal): Promise<ChannelPayload> {
  const item = await getJson<ItemNode>(`/items/${id}`, signal);
  const comments = flattenComments(item.children, 2, { remaining: limit * 3 });

  const header = [
    `${item.points ?? 0} points · by ${item.author ?? "unknown"}${item.created_at ? ` · ${item.created_at}` : ""}`,
    item.url ? `Link: ${item.url}` : null,
  ].filter((line): line is string => Boolean(line));

  return {
    title: item.title ?? `Hacker News item ${id}`,
    url: discussionUrl(id),
    content: [
      header.join("\n"),
      ...(commentText(item.text) ? ["", commentText(item.text)] : []),
      ...(comments.length ? ["", "Top comments:", ...comments] : []),
    ].join("\n"),
  };
}

async function frontPage(limit: number, signal: AbortSignal): Promise<ChannelPayload> {
  const data = await getJson<{ hits: Hit[] }>(`/search?tags=front_page&hitsPerPage=${limit}`, signal);
  return {
    title: "Hacker News front page",
    url: "https://news.ycombinator.com/",
    items: data.hits.map(hitToItem),
  };
}

async function searchStories(request: ChannelRequest, signal: AbortSignal): Promise<ChannelPayload> {
  const query = request.target.replace(/\s+/g, " ").trim().slice(0, 200);
  if (!query) throw new ChannelBackendError("A search query is required.", "invalid_target", { fatal: true });

  const data = await getJson<{ hits: Hit[] }>(
    `/search?query=${encodeURIComponent(query)}&tags=story&hitsPerPage=${request.limit}`,
    signal
  );
  return { items: data.hits.map(hitToItem) };
}

const algoliaBackend: ChannelBackend = {
  id: "hn-algolia",
  label: "Hacker News search API",
  actions: ["read", "search"],
  async probe(): Promise<BackendHealth> {
    try {
      await getJson<{ hits: Hit[] }>("/search?tags=front_page&hitsPerPage=1", AbortSignal.timeout(6_000));
      return { status: "ready", detail: "Reachable. No key needed." };
    } catch (error) {
      return {
        status: "unavailable",
        detail: error instanceof Error ? error.message : "Hacker News could not be reached.",
      };
    }
  },
  async run(request, signal) {
    if (request.action === "search") return searchStories(request, signal);

    const target = parseHackerNewsTarget(request.target);
    if (!target) {
      throw new ChannelBackendError(
        "Use a news.ycombinator.com item link, an item id, or `front_page`.",
        "invalid_target",
        { fatal: true }
      );
    }
    return target.kind === "front_page"
      ? frontPage(request.limit, signal)
      : readItem(target.id, request.limit, signal);
  },
};

export const hackerNewsBackends: readonly ChannelBackend[] = [algoliaBackend];
