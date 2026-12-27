import { isFirecrawlConfigured } from "@/lib/firecrawl/client";
import { performWebPageFetch, performWebSearch } from "@/lib/ai/tools/web";

import {
  ChannelBackendError,
  type ChannelBackend,
  type ChannelItem,
} from "./types";

/**
 * The generic web: any page, or a search. This delegates to the existing web
 * tools (Firecrawl, then Jina Reader, then a direct fetch) rather than
 * reimplementing them, so a link the router cannot place still resolves.
 */
const webBackend: ChannelBackend = {
  id: "web-reader",
  label: "Web reader and search",
  actions: ["read", "search"],
  async probe() {
    return {
      status: "ready",
      detail: isFirecrawlConfigured()
        ? "Firecrawl is configured, with Jina Reader and a direct fetch as fallbacks."
        : "Uses Jina Reader and a direct fetch (Firecrawl is not configured).",
    };
  },
  async run(request) {
    if (request.action === "search") {
      const result = await performWebSearch(request.target, request.limit);
      if (!result.ok || result.results.length === 0) {
        throw new ChannelBackendError(result.message || "The web search found nothing.", "not_found");
      }
      return {
        items: result.results.map<ChannelItem>((hit) => ({
          title: hit.title,
          url: hit.url,
          snippet: hit.snippet || null,
          meta: { source: hit.source },
        })),
      };
    }

    // The page limit applies before paging, so ask for enough to cover the window.
    const page = await performWebPageFetch(request.target, request.offset + request.maxChars);
    if (!page.ok) {
      throw new ChannelBackendError(page.message, "unavailable");
    }
    return { title: page.title, url: page.url, content: page.content };
  },
};

export const webBackends: readonly ChannelBackend[] = [webBackend];
