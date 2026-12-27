import { decodeHtmlEntities, normalizeWhitespace, stripTags } from "@/lib/ai/tools/web";

import { clip, fetchPublicText } from "./http";
import {
  ChannelBackendError,
  type ChannelBackend,
  type ChannelItem,
  type ChannelPayload,
  type ChannelRequest,
} from "./types";

const MAX_FEED_ENTRIES = 50;
const FEED_ACCEPT = "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, text/html;q=0.5, */*;q=0.1";

export interface FeedEntry {
  title: string;
  url: string | null;
  author: string | null;
  publishedAt: string | null;
  summary: string | null;
}

export interface ParsedFeed {
  title: string | null;
  link: string | null;
  entries: FeedEntry[];
}

/** Feed text arrives as CDATA, escaped HTML or plain text; return plain text for all three. */
export function feedText(raw: string | null | undefined): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  const cdata = /^<!\[CDATA\[([\s\S]*?)\]\]>$/.exec(trimmed);
  const html = cdata ? cdata[1] : decodeHtmlEntities(trimmed);
  return normalizeWhitespace(decodeHtmlEntities(stripTags(html)));
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function tagContent(block: string, name: string): string | null {
  const match = new RegExp(`<${escapeRegExp(name)}(?:\\s[^>]*)?>([\\s\\S]*?)</${escapeRegExp(name)}>`, "i").exec(block);
  return match ? match[1] : null;
}

function attributes(tag: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const match of tag.matchAll(/([a-zA-Z_:][-\w:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    result[match[1].toLowerCase()] = decodeHtmlEntities(match[2] ?? match[3] ?? "");
  }
  return result;
}

function entryLink(block: string): string | null {
  let fallback: string | null = null;
  for (const match of block.matchAll(/<link\b[^>]*>/gi)) {
    const attrs = attributes(match[0]);
    if (!attrs.href) continue;
    if (!attrs.rel || attrs.rel === "alternate") return attrs.href;
    fallback ??= attrs.href;
  }

  const text = feedText(tagContent(block, "link"));
  if (text) return text;

  const guid = tagContent(block, "guid");
  if (guid && /^https?:\/\//i.test(guid.trim())) return guid.trim();
  return fallback;
}

function isoDate(raw: string | null): string | null {
  const text = feedText(raw);
  if (!text) return null;
  const time = Date.parse(text);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

function resolveLink(link: string | null, base: string): string | null {
  if (!link) return null;
  try {
    const resolved = new URL(link, base);
    return resolved.protocol === "http:" || resolved.protocol === "https:" ? resolved.toString() : null;
  } catch {
    return null;
  }
}

function firstText(block: string, names: string[]): string | null {
  for (const name of names) {
    const value = feedText(tagContent(block, name));
    if (value) return value;
  }
  return null;
}

export function looksLikeFeed(text: string): boolean {
  return /<(rss|feed|rdf:RDF)\b/i.test(text.slice(0, 4000));
}

/** Parses RSS 2.0, RSS 1.0 (RDF) and Atom without evaluating any markup. */
export function parseFeed(xml: string, baseUrl: string): ParsedFeed {
  const entryPattern = /<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi;
  const firstEntry = xml.search(/<(item|entry)(?:\s[^>]*)?>/i);
  const head = firstEntry === -1 ? xml : xml.slice(0, firstEntry);

  const entries: FeedEntry[] = [];
  for (const match of xml.matchAll(entryPattern)) {
    if (entries.length >= MAX_FEED_ENTRIES) break;
    const block = match[2];

    const author =
      firstText(block, ["dc:creator", "author"]) ??
      firstText(tagContent(block, "author") ?? "", ["name"]);

    entries.push({
      title: firstText(block, ["title"]) ?? "(untitled)",
      url: resolveLink(entryLink(block), baseUrl),
      author,
      publishedAt: isoDate(
        tagContent(block, "pubDate") ??
          tagContent(block, "published") ??
          tagContent(block, "updated") ??
          tagContent(block, "dc:date")
      ),
      summary: firstText(block, ["description", "summary", "content:encoded", "content"]),
    });
  }

  return {
    title: firstText(head, ["title"]),
    link: resolveLink(entryLink(head), baseUrl),
    entries,
  };
}

/** Finds `<link rel="alternate" type="application/rss+xml" href=…>` in an HTML page. */
export function discoverFeedUrl(html: string, pageUrl: string): string | null {
  for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
    const attrs = attributes(match[0]);
    const isFeedType = /(rss|atom)\+xml|application\/xml|text\/xml/i.test(attrs.type ?? "");
    if (attrs.rel?.toLowerCase().split(/\s+/).includes("alternate") && isFeedType && attrs.href) {
      return resolveLink(attrs.href, pageUrl);
    }
  }
  return null;
}

function normalizeFeedTarget(target: string): string {
  const trimmed = target.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (!/\s/.test(trimmed) && trimmed.includes(".")) return `https://${trimmed}`;
  throw new ChannelBackendError(
    "Give the feed or site as a full https:// link.",
    "invalid_target",
    { fatal: true }
  );
}

async function readFeed(request: ChannelRequest, signal: AbortSignal): Promise<ChannelPayload> {
  const url = normalizeFeedTarget(request.target);

  let response = await fetchPublicText(url, { accept: FEED_ACCEPT, signal });
  if (response.status === 404 || response.status === 410) {
    throw new ChannelBackendError("No feed or page exists at that address.", "not_found", { fatal: true });
  }
  if (response.status >= 400) {
    throw new ChannelBackendError(`The server returned status ${response.status}.`, "failed");
  }

  // A site address rather than a feed address: follow its advertised feed once.
  if (!looksLikeFeed(response.text)) {
    const discovered = discoverFeedUrl(response.text, response.url);
    if (!discovered) {
      throw new ChannelBackendError(
        "That address is not an RSS or Atom feed, and the page does not advertise one.",
        "invalid_target",
        { fatal: true, fix: "Use fetchWebPage to read it as a normal page." }
      );
    }
    response = await fetchPublicText(discovered, { accept: FEED_ACCEPT, signal });
    if (response.status >= 400 || !looksLikeFeed(response.text)) {
      throw new ChannelBackendError("The advertised feed could not be read.", "failed");
    }
  }

  const feed = parseFeed(response.text, response.url);
  if (feed.entries.length === 0) {
    throw new ChannelBackendError("The feed has no entries.", "not_found", { fatal: true });
  }

  const items = feed.entries.slice(0, request.limit).map<ChannelItem>((entry) => ({
    title: entry.title,
    url: entry.url,
    author: entry.author,
    publishedAt: entry.publishedAt,
    snippet: entry.summary ? clip(entry.summary, 400) : null,
  }));

  return { title: feed.title, url: feed.link ?? response.url, items };
}

const feedBackend: ChannelBackend = {
  id: "feed-parser",
  label: "Built-in RSS/Atom parser",
  actions: ["read"],
  async probe() {
    return { status: "ready", detail: "Built in. No setup needed." };
  },
  run: readFeed,
};

export const rssBackends: readonly ChannelBackend[] = [feedBackend];
