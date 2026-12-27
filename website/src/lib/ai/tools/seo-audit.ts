import { tool } from "ai";
import { z } from "zod";

import { createSafeHttpGateway } from "@/lib/flows/http";
import type { ToolContext } from "../types";

/**
 * A free SEO check of one public page. It fetches the page through the same
 * address-checking client the automations use (so it cannot be pointed at an
 * internal service), reads the HTML, and reports what is present and what is
 * missing. No paid API is used and no third party sees the page.
 */
export type SeoIssue = { severity: "high" | "medium" | "low"; message: string };

export type SeoReport = {
  url: string;
  status: number;
  title: string | null;
  titleLength: number;
  description: string | null;
  descriptionLength: number;
  canonical: string | null;
  language: string | null;
  h1: string[];
  headingCount: number;
  wordCount: number;
  images: { total: number; missingAlt: number };
  links: { internal: number; external: number };
  hasViewport: boolean;
  noindex: boolean;
  openGraph: { title: boolean; description: boolean; image: boolean };
  structuredData: boolean;
  issues: SeoIssue[];
  score: number;
};

const clean = (value: string) =>
  value
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

function metaContent(html: string, key: string, attribute: "name" | "property" = "name") {
  const tags = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    if (!new RegExp(`${attribute}\\s*=\\s*["']${key}["']`, "i").test(tag)) continue;
    const content = /content\s*=\s*["']([^"']*)["']/i.exec(tag);
    if (content) return clean(content[1]);
  }
  return null;
}

export function analyzeSeo(html: string, pageUrl: string, status = 200): SeoReport {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const titleText = title ? clean(title[1]) || null : null;
  const description = metaContent(html, "description");
  const canonicalTag = /<link\b[^>]*rel\s*=\s*["']canonical["'][^>]*>/i.exec(html);
  const canonical = canonicalTag
    ? (/href\s*=\s*["']([^"']*)["']/i.exec(canonicalTag[0])?.[1] ?? null)
    : null;
  const language = /<html\b[^>]*\blang\s*=\s*["']([^"']*)["']/i.exec(html)?.[1] ?? null;
  const h1 = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)]
    .map((match) => clean(match[1]))
    .filter(Boolean);
  const headingCount = (html.match(/<h[1-6]\b/gi) ?? []).length;
  const body = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ");
  const wordCount = (clean(body).match(/\S+/g) ?? []).length;
  const imageTags = html.match(/<img\b[^>]*>/gi) ?? [];
  const missingAlt = imageTags.filter((tag) => !/\balt\s*=\s*["'][^"']+["']/i.test(tag)).length;

  let host = "";
  try {
    host = new URL(pageUrl).hostname;
  } catch {
    host = "";
  }
  let internal = 0;
  let external = 0;
  for (const match of html.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"'#][^"']*)["']/gi)) {
    const href = match[1];
    if (/^(mailto:|tel:|javascript:)/i.test(href)) continue;
    try {
      if (new URL(href, pageUrl).hostname === host) internal += 1;
      else external += 1;
    } catch {
      // A link that does not parse counts as neither.
    }
  }

  const report: SeoReport = {
    url: pageUrl,
    status,
    title: titleText,
    titleLength: titleText?.length ?? 0,
    description,
    descriptionLength: description?.length ?? 0,
    canonical,
    language,
    h1,
    headingCount,
    wordCount,
    images: { total: imageTags.length, missingAlt },
    links: { internal, external },
    hasViewport: metaContent(html, "viewport") !== null,
    noindex: /noindex/i.test(metaContent(html, "robots") ?? ""),
    openGraph: {
      title: metaContent(html, "og:title", "property") !== null,
      description: metaContent(html, "og:description", "property") !== null,
      image: metaContent(html, "og:image", "property") !== null,
    },
    structuredData: /<script\b[^>]*application\/ld\+json/i.test(html),
    issues: [],
    score: 100,
  };

  const issue = (severity: SeoIssue["severity"], message: string, cost: number) => {
    report.issues.push({ severity, message });
    report.score -= cost;
  };
  if (status >= 400) issue("high", `The page answered with status ${status}.`, 40);
  if (report.noindex) issue("high", "The page tells search engines not to index it (noindex).", 30);
  if (!report.title) issue("high", "There is no <title>.", 20);
  else if (report.titleLength < 15 || report.titleLength > 65)
    issue("medium", `The title is ${report.titleLength} characters; aim for 15 to 65.`, 6);
  if (!report.description) issue("high", "There is no meta description.", 15);
  else if (report.descriptionLength < 70 || report.descriptionLength > 165)
    issue("medium", `The meta description is ${report.descriptionLength} characters; aim for 70 to 165.`, 5);
  if (report.h1.length === 0) issue("high", "There is no <h1>.", 12);
  else if (report.h1.length > 1)
    issue("low", `There are ${report.h1.length} <h1> headings; one is clearest.`, 3);
  if (!report.canonical) issue("low", "There is no canonical link.", 3);
  if (!report.language) issue("low", "The <html> tag has no lang attribute.", 3);
  if (!report.hasViewport)
    issue("medium", "There is no viewport meta tag, so the page may not work well on phones.", 8);
  if (missingAlt > 0)
    issue("medium", `${missingAlt} of ${imageTags.length} images have no alt text.`, Math.min(8, 2 + missingAlt));
  if (wordCount < 200) issue("medium", `Only ${wordCount} words of text; thin pages rarely rank.`, 6);
  if (!report.openGraph.title || !report.openGraph.image)
    issue("low", "Open Graph title or image is missing, so shared links look bare.", 3);
  if (internal === 0) issue("low", "The page links to no other page on its own site.", 3);
  report.score = Math.max(0, report.score);
  return report;
}

export function auditSeo(ctx: ToolContext) {
  void ctx;
  return tool({
    description:
      "Check one public web page for SEO problems (title, description, headings, images, links, mobile, indexing, social tags) and return a score with a prioritized fix list. Free: no API or third party is used.",
    inputSchema: z.object({ url: z.string().url().describe("The public http/https page to audit") }),
    execute: async ({ url }) => {
      const result = await createSafeHttpGateway().request({
        method: "GET",
        url,
        headers: { accept: "text/html,application/xhtml+xml" },
        query: {},
        body: { kind: "none" },
        timeoutMs: 15_000,
        maxBytes: 2_000_000,
        followRedirects: true,
        responseFormat: "text",
        signal: AbortSignal.timeout(20_000),
      });
      const html = typeof result.body === "string" ? result.body : "";
      if (!html) {
        return { type: "seo-audit", url, error: `The page returned no readable HTML (status ${result.status}).` };
      }
      return { type: "seo-audit", report: analyzeSeo(html, result.url || url, result.status) };
    },
  });
}
