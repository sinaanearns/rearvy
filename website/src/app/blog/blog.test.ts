import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { BLOG_POSTS, BLOG_TOPICS, blogPostHref } from "@/lib/rearvy-labs/blog";
import BlogPage from "./page";
import BlogPostPage, { generateMetadata, generateStaticParams } from "./[slug]/page";
import { RESOURCE_GROUPS } from "./resources";

test("the hub links to all articles, topic anchors, and public resources", () => {
  const html = renderToStaticMarkup(createElement(BlogPage));
  const slugs = BLOG_POSTS.map(({ slug }) => slug);
  assert.equal(new Set(slugs).size, slugs.length);
  assert.deepEqual(generateStaticParams(), slugs.map((slug) => ({ slug })));

  for (const slug of slugs) {
    assert.match(slug, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.ok(html.includes(`href="${blogPostHref(slug)}"`), slug);
  }

  for (const id of ["all-posts", "resources", ...Object.keys(BLOG_TOPICS).map((topic) => `topic-${topic}`), ...RESOURCE_GROUPS.map((group) => group.id)]) {
    assert.ok(html.includes(`href="#${id}"`), id);
    assert.equal(html.split(` id="${id}"`).length - 1, 1, id);
  }

  for (const { links } of RESOURCE_GROUPS) {
    for (const { href } of links) {
      assert.ok(html.includes(`href="${href}"`), href);
    }
  }
});

test("each post serves its article body with a canonical URL and a link back to posts", async () => {
  for (const post of BLOG_POSTS) {
    const props = { params: Promise.resolve({ slug: post.slug }) };
    const metadata = await generateMetadata(props);
    assert.equal(metadata.alternates?.canonical, blogPostHref(post.slug));
    assert.ok(metadata.openGraph && "type" in metadata.openGraph);
    assert.equal(metadata.openGraph.type, "article");

    const html = renderToStaticMarkup(await BlogPostPage(props));
    assert.ok(html.includes(`href="/blog#all-posts"`), post.slug);
    assert.ok(html.includes(`href="${post.relatedHref}"`), post.slug);
    assert.equal(html.match(/<article\b/g)?.length, 1, post.slug);
    assert.ok(html.includes(post.body[0]), post.slug);
  }
});
