import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import sitemap from "./sitemap";
import { BLOG_POSTS, BLOG_UPDATED_AT, blogPostHref } from "@/lib/rearvy-labs/blog";
import { HOMEPAGE_UPDATED_AT } from "@/lib/seo/homepage";

const originalAppUrl = process.env.NEXT_PUBLIC_APP_URL;

afterEach(() => {
  if (originalAppUrl === undefined) {
    delete process.env.NEXT_PUBLIC_APP_URL;
  } else {
    process.env.NEXT_PUBLIC_APP_URL = originalAppUrl;
  }
});

test("sitemap includes public marketing and policy routes", () => {
  const urls = new Set(sitemap().map((entry) => new URL(entry.url).pathname));

  for (const pathname of [
    "/",
    "/labs",
    "/glims",
    "/myaicrm",
    "/download",
    "/developers",
    "/blog",
    "/contact",
    "/privacy-policy",
    "/report-issue",
    "/terms",
  ]) {
    assert.equal(urls.has(pathname), true, pathname);
  }
  assert.equal(urls.has("/ai"), false, "The AI homepage is canonical at /");
  assert.equal(urls.has("/security"), false);
  assert.equal(urls.has("/glimpse"), false);
  // The guide and updates pages were removed; their old URLs redirect home.
  assert.equal(urls.has("/features"), false);
  assert.equal(urls.has("/updates"), false);
});

test("sitemap lists the blog and every published article", () => {
  const pages = new Map(sitemap().map((entry) => [new URL(entry.url).pathname, entry]));
  assert.equal(pages.get("/blog")?.lastModified, BLOG_UPDATED_AT);
  for (const { slug } of BLOG_POSTS) {
    assert.ok(pages.has(blogPostHref(slug)), slug);
  }
});

test("homepage sitemap date reflects its content update without changing unrelated pages", () => {
  const entries = sitemap();
  const homepage = entries.find((entry) => new URL(entry.url).pathname === "/");
  const terms = entries.find((entry) => new URL(entry.url).pathname === "/terms");

  assert.equal(homepage?.lastModified, HOMEPAGE_UPDATED_AT);
  assert.equal((terms?.lastModified as Date).toISOString().slice(0, 10), "2026-06-06");
  assert.deepEqual(sitemap(), entries);
});

test("sitemap excludes account and app-only routes", () => {
  const urls = new Set(sitemap().map((entry) => new URL(entry.url).pathname));

  for (const pathname of [
    "/login",
    "/signup",
    "/chat",
    "/work",
    "/developer",
    "/settings",
    "/data-delete",
  ]) {
    assert.equal(urls.has(pathname), false, pathname);
  }
});

test("sitemap uses the canonical www production host", () => {
  process.env.NEXT_PUBLIC_APP_URL = "https://rearvy.com";

  const hosts = new Set(sitemap().map((entry) => new URL(entry.url).host));

  assert.deepEqual([...hosts], ["www.rearvy.com"]);
});
