import assert from "node:assert/strict";
import test from "node:test";

import { parseGithubTarget } from "./github.ts";
import { commentText, parseHackerNewsTarget } from "./hackernews.ts";
import { flattenComments, parseRedditTarget } from "./reddit.ts";
import { discoverFeedUrl, feedText, looksLikeFeed, parseFeed } from "./rss.ts";

// ---------------------------------------------------------------------------
// GitHub
// ---------------------------------------------------------------------------

test("parseGithubTarget reads repositories, issues, pull requests and files", () => {
  assert.deepEqual(parseGithubTarget("https://github.com/Panniantong/Agent-Reach"), {
    kind: "repo",
    owner: "Panniantong",
    repo: "Agent-Reach",
  });
  assert.deepEqual(parseGithubTarget("https://github.com/vercel/next.js.git"), {
    kind: "repo",
    owner: "vercel",
    repo: "next.js",
  });
  assert.deepEqual(parseGithubTarget("https://github.com/vercel/next.js/issues/42"), {
    kind: "issue",
    owner: "vercel",
    repo: "next.js",
    number: 42,
    pull: false,
  });
  assert.deepEqual(parseGithubTarget("https://github.com/vercel/next.js/pull/7?diff=split"), {
    kind: "issue",
    owner: "vercel",
    repo: "next.js",
    number: 7,
    pull: true,
  });
  assert.deepEqual(parseGithubTarget("https://github.com/o/r/blob/main/docs/guide.md"), {
    kind: "file",
    owner: "o",
    repo: "r",
    ref: "main",
    path: "docs/guide.md",
  });
  assert.deepEqual(parseGithubTarget("facebook/react"), {
    kind: "repo",
    owner: "facebook",
    repo: "react",
  });
});

test("parseGithubTarget rejects site pages, other hosts and malformed names", () => {
  assert.equal(parseGithubTarget("https://github.com/settings/profile"), null);
  assert.equal(parseGithubTarget("https://github.com/search?q=x"), null);
  assert.equal(parseGithubTarget("https://gitlab.com/o/r"), null);
  assert.equal(parseGithubTarget("https://github.com/o"), null);
  assert.equal(parseGithubTarget("../etc/passwd"), null);
  assert.equal(parseGithubTarget("just a query"), null);
});

// ---------------------------------------------------------------------------
// Reddit
// ---------------------------------------------------------------------------

test("parseRedditTarget reads posts and subreddits", () => {
  assert.deepEqual(parseRedditTarget("https://www.reddit.com/r/startups/comments/1abc23/some_title/"), {
    kind: "post",
    id: "1abc23",
  });
  assert.deepEqual(parseRedditTarget("https://old.reddit.com/comments/xyz987"), {
    kind: "post",
    id: "xyz987",
  });
  assert.deepEqual(parseRedditTarget("https://redd.it/1abc23"), { kind: "post", id: "1abc23" });
  assert.deepEqual(parseRedditTarget("r/startups"), { kind: "subreddit", name: "startups", sort: "hot" });
  assert.deepEqual(parseRedditTarget("https://www.reddit.com/r/startups/top/"), {
    kind: "subreddit",
    name: "startups",
    sort: "top",
  });
  assert.deepEqual(parseRedditTarget("https://www.reddit.com/r/startups/wiki/"), {
    kind: "subreddit",
    name: "startups",
    sort: "hot",
  });
  assert.equal(parseRedditTarget("https://example.com/r/startups"), null);
});

test("flattenComments honours depth and the comment budget", () => {
  const listing = {
    data: {
      children: [
        {
          kind: "t1",
          data: {
            author: "a",
            body: "top",
            score: 10,
            replies: {
              data: {
                children: [
                  {
                    kind: "t1",
                    data: {
                      author: "b",
                      body: "reply",
                      score: 2,
                      replies: {
                        data: {
                          children: [{ kind: "t1", data: { author: "c", body: "too deep", score: 1 } }],
                        },
                      },
                    },
                  },
                ],
              },
            },
          },
        },
        { kind: "more", data: { body: "ignored" } },
        { kind: "t1", data: { author: "d", body: "second top", score: 5 } },
      ],
    },
  };

  const lines = flattenComments(listing, 1, { remaining: 10 });
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^— u\/a \(10 points\): top$/);
  assert.match(lines[1], /^ {2}— u\/b/);
  assert.match(lines[2], /u\/d/);

  assert.equal(flattenComments(listing, 1, { remaining: 1 }).length, 1);
  assert.deepEqual(flattenComments("", 1, { remaining: 5 }), []);
});

// ---------------------------------------------------------------------------
// Hacker News
// ---------------------------------------------------------------------------

test("parseHackerNewsTarget reads items and the front page", () => {
  assert.deepEqual(parseHackerNewsTarget("https://news.ycombinator.com/item?id=8863"), { kind: "item", id: 8863 });
  assert.deepEqual(parseHackerNewsTarget("8863"), { kind: "item", id: 8863 });
  assert.deepEqual(parseHackerNewsTarget("front_page"), { kind: "front_page" });
  assert.deepEqual(parseHackerNewsTarget("https://news.ycombinator.com/"), { kind: "front_page" });
  assert.equal(parseHackerNewsTarget("https://example.com/item?id=1"), null);
  assert.equal(parseHackerNewsTarget("ai agents"), null);
});

test("commentText turns HN comment HTML into plain text", () => {
  assert.equal(
    commentText("Great point.<p>See <a href=\"https://x.test\">this</a> &amp; that<br>done&#x27;s"),
    "Great point. See this & that done's"
  );
  assert.equal(commentText(null), "");
});

// ---------------------------------------------------------------------------
// RSS / Atom
// ---------------------------------------------------------------------------

const RSS = `<?xml version="1.0"?>
<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>Example &amp; Co</title>
    <link>https://example.com/</link>
    <atom:link href="https://example.com/feed.xml" rel="self" type="application/rss+xml"/>
    <item>
      <title><![CDATA[First <b>post</b>]]></title>
      <link>https://example.com/posts/1</link>
      <dc:creator>Ada</dc:creator>
      <pubDate>Tue, 01 Oct 2026 10:00:00 GMT</pubDate>
      <description>&lt;p&gt;Hello &amp;amp; welcome&lt;/p&gt;</description>
    </item>
    <item>
      <title>Second</title>
      <link>/posts/2</link>
      <guid>tag:example.com,2026:2</guid>
      <content:encoded><![CDATA[<p>Rich <em>body</em></p>]]></content:encoded>
    </item>
  </channel>
</rss>`;

const ATOM = `<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Atom Blog</title>
  <link rel="self" href="https://blog.test/atom.xml"/>
  <link rel="alternate" href="https://blog.test/"/>
  <entry>
    <title>Entry one</title>
    <link rel="alternate" href="https://blog.test/one"/>
    <link rel="replies" href="https://blog.test/one/comments"/>
    <author><name>Grace</name></author>
    <updated>2026-09-30T08:00:00Z</updated>
    <summary type="html">&lt;b&gt;Short&lt;/b&gt; summary</summary>
  </entry>
</feed>`;

test("parseFeed reads RSS 2.0 entries, CDATA, escaped HTML and relative links", () => {
  const feed = parseFeed(RSS, "https://example.com/feed.xml");
  assert.equal(feed.title, "Example & Co");
  assert.equal(feed.link, "https://example.com/");
  assert.equal(feed.entries.length, 2);

  assert.deepEqual(feed.entries[0], {
    title: "First post",
    url: "https://example.com/posts/1",
    author: "Ada",
    publishedAt: "2026-10-01T10:00:00.000Z",
    summary: "Hello & welcome",
  });
  assert.equal(feed.entries[1].url, "https://example.com/posts/2");
  assert.equal(feed.entries[1].summary, "Rich body");
});

test("parseFeed reads Atom entries and prefers the alternate link", () => {
  const feed = parseFeed(ATOM, "https://blog.test/atom.xml");
  assert.equal(feed.title, "Atom Blog");
  assert.equal(feed.link, "https://blog.test/");
  assert.deepEqual(feed.entries[0], {
    title: "Entry one",
    url: "https://blog.test/one",
    author: "Grace",
    publishedAt: "2026-09-30T08:00:00.000Z",
    summary: "Short summary",
  });
});

test("parseFeed drops non-http links and never expands markup", () => {
  const feed = parseFeed(
    `<rss><channel><title>x</title><item><title>t</title><link>javascript:alert(1)</link><description>&lt;script&gt;alert(1)&lt;/script&gt;ok</description></item></channel></rss>`,
    "https://x.test/feed"
  );
  assert.equal(feed.entries[0].url, null);
  assert.equal(feed.entries[0].summary?.includes("<"), false);
});

test("looksLikeFeed and discoverFeedUrl tell feeds from pages and find advertised feeds", () => {
  assert.equal(looksLikeFeed(RSS), true);
  assert.equal(looksLikeFeed(ATOM), true);
  assert.equal(looksLikeFeed("<!doctype html><html><head></head></html>"), false);

  const html = `<html><head>
    <link rel="stylesheet" href="/a.css">
    <link href="/blog/feed.xml" type="application/atom+xml" rel="alternate" title="Blog">
  </head></html>`;
  assert.equal(discoverFeedUrl(html, "https://site.test/blog/"), "https://site.test/blog/feed.xml");
  assert.equal(discoverFeedUrl("<html><head></head></html>", "https://site.test/"), null);
});

test("feedText handles CDATA, escaped HTML and plain text", () => {
  assert.equal(feedText("<![CDATA[<p>Hi <b>there</b></p>]]>"), "Hi there");
  assert.equal(feedText("&lt;p&gt;Hi&lt;/p&gt;"), "Hi");
  assert.equal(feedText("Tom &amp; Jerry"), "Tom & Jerry");
  assert.equal(feedText(null), "");
});
