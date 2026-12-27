import assert from "node:assert/strict";
import test from "node:test";

import {
  detectChannel,
  getChannelStatus,
  inferAction,
  normalizeChannelRequest,
  runChannel,
} from "./registry.ts";
import {
  ChannelBackendError,
  type ChannelBackend,
  type ChannelDefinition,
} from "./types.ts";

function backend(
  id: string,
  run: ChannelBackend["run"],
  overrides: Partial<ChannelBackend> = {}
): ChannelBackend {
  return {
    id,
    label: id,
    actions: ["read", "search"],
    probe: async () => ({ status: "ready", detail: "ok" }),
    run,
    ...overrides,
  };
}

function channels(...backends: ChannelBackend[]): ChannelDefinition[] {
  return [{ id: "github", label: "GitHub", description: "test", backends }];
}

test("detectChannel routes links by host and feed shape", () => {
  assert.equal(detectChannel("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), "youtube");
  assert.equal(detectChannel("https://youtu.be/dQw4w9WgXcQ"), "youtube");
  assert.equal(detectChannel("https://github.com/o/r"), "github");
  assert.equal(detectChannel("https://old.reddit.com/r/startups"), "reddit");
  assert.equal(detectChannel("https://news.ycombinator.com/item?id=1"), "hackernews");
  assert.equal(detectChannel("https://example.com/blog/feed.xml"), "rss");
  assert.equal(detectChannel("https://example.com/feed/"), "rss");
  assert.equal(detectChannel("https://example.com/post?format=rss"), "rss");
  assert.equal(detectChannel("https://example.com/about"), "web");
  assert.equal(detectChannel("r/startups"), "reddit");
  assert.equal(detectChannel("/r/startups/top"), "reddit");
  assert.equal(detectChannel("how to cook rice"), null);
  assert.equal(detectChannel("facebook/react"), null);
});

test("inferAction reads links and shorthands, and searches plain text", () => {
  assert.equal(inferAction("github", "https://github.com/o/r"), "read");
  assert.equal(inferAction("github", "facebook/react"), "read");
  assert.equal(inferAction("github", "agent browser framework"), "search");
  assert.equal(inferAction("reddit", "r/startups"), "read");
  assert.equal(inferAction("reddit", "best crm for startups"), "search");
  assert.equal(inferAction("hackernews", "front_page"), "read");
  assert.equal(inferAction("hackernews", "rust async"), "search");
  assert.equal(inferAction("youtube", "dQw4w9WgXcQ"), "search");
  assert.equal(inferAction("rss", "example.com/feed"), "read");
  assert.equal(inferAction("web", "latest llm benchmarks"), "search");
});

test("normalizeChannelRequest clamps numbers and requires a channel for plain text", () => {
  const request = normalizeChannelRequest({
    target: "https://github.com/o/r",
    limit: 999,
    maxChars: 10,
    offset: -5,
    language: " EN ",
  });
  assert.equal(request.channel, "github");
  assert.equal(request.action, "read");
  assert.equal(request.limit, 25);
  assert.equal(request.maxChars, 500);
  assert.equal(request.offset, 0);
  assert.equal(request.language, "en");

  assert.throws(() => normalizeChannelRequest({ target: "plain text" }), ChannelBackendError);
  assert.throws(() => normalizeChannelRequest({ target: "   " }), ChannelBackendError);
});

test("runChannel returns the first backend that answers and records the attempts", async () => {
  const calls: string[] = [];
  const result = await runChannel(
    { target: "o/r", channel: "github" },
    {
      channels: channels(
        backend("first", async () => {
          calls.push("first");
          throw new ChannelBackendError("blocked here", "blocked", { fix: "Use a proxy." });
        }),
        backend("second", async () => {
          calls.push("second");
          return { title: "Repo", url: "https://github.com/o/r", content: "hello" };
        }),
        backend("third", async () => {
          calls.push("third");
          return { content: "never" };
        })
      ),
    }
  );

  assert.deepEqual(calls, ["first", "second"]);
  assert.equal(result.ok, true);
  assert.equal(result.backend, "second");
  assert.equal(result.content, "hello");
  assert.equal(result.untrustedContent, true);
  assert.deepEqual(
    result.attempts.map((attempt) => [attempt.backend, attempt.ok]),
    [
      ["first", false],
      ["second", true],
    ]
  );
});

test("runChannel stops at a fatal error instead of trying fallbacks", async () => {
  let fallbackRan = false;
  const result = await runChannel(
    { target: "o/missing", channel: "github" },
    {
      channels: channels(
        backend("primary", async () => {
          throw new ChannelBackendError("Not found", "not_found", { fatal: true });
        }),
        backend("fallback", async () => {
          fallbackRan = true;
          return { content: "x" };
        })
      ),
    }
  );

  assert.equal(fallbackRan, false);
  assert.equal(result.ok, false);
  assert.equal(result.errorCode, "not_found");
});

test("runChannel explains every failed backend and surfaces the fixes", async () => {
  const result = await runChannel(
    { target: "o/r", channel: "github" },
    {
      channels: channels(
        backend("api", async () => {
          throw new ChannelBackendError("No credentials.", "needs_setup", { fix: "Set TOKEN." });
        }),
        backend("scrape", async () => {
          throw new Error("socket hang up");
        })
      ),
    }
  );

  assert.equal(result.ok, false);
  assert.equal(result.errorCode, "failed");
  assert.match(result.message, /api: No credentials\./);
  assert.match(result.message, /scrape: socket hang up/);
  assert.match(result.message, /Fix: Set TOKEN\./);
  assert.equal(result.attempts.length, 2);
});

test("runChannel only uses backends that support the action", async () => {
  const result = await runChannel(
    { target: "query words", channel: "github", action: "search" },
    {
      channels: channels(
        backend("reader", async () => ({ content: "wrong" }), { actions: ["read"] }),
        backend("searcher", async () => ({
          items: [
            { title: "a", url: "https://a.test" },
            { title: "b", url: "https://b.test" },
          ],
        }))
      ),
    }
  );

  assert.equal(result.backend, "searcher");
  assert.equal(result.items?.length, 2);

  const unsupported = await runChannel(
    { target: "x", channel: "github", action: "search" },
    { channels: channels(backend("reader", async () => ({}), { actions: ["read"] })) }
  );
  assert.equal(unsupported.ok, false);
  assert.match(unsupported.message, /does not support "search"/);
});

test("runChannel pages long content with nextOffset and caps list items", async () => {
  const content = "a".repeat(1200);
  const defs = channels(
    backend("long", async () => ({
      content,
      items: Array.from({ length: 30 }, (_, index) => ({ title: String(index), url: null })),
    }))
  );

  const first = await runChannel({ target: "o/r", channel: "github", maxChars: 500, limit: 5 }, { channels: defs });
  assert.equal(first.content?.length, 500);
  assert.equal(first.truncated, true);
  assert.equal(first.nextOffset, 500);
  assert.equal(first.totalChars, 1200);
  assert.equal(first.items?.length, 5);

  const last = await runChannel(
    { target: "o/r", channel: "github", maxChars: 500, offset: 1000 },
    { channels: defs }
  );
  assert.equal(last.content?.length, 200);
  assert.equal(last.truncated, false);
  assert.equal(last.nextOffset, undefined);
});

test("runChannel times a stuck backend out and moves on", async () => {
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    const result = await runChannel(
      { target: "o/r", channel: "github" },
      {
        backendTimeoutMs: 30,
        channels: channels(
          backend(
            "stuck",
            (_request, signal) =>
              new Promise((_resolve, reject) => {
                signal.addEventListener("abort", () => reject(signal.reason));
              })
          ),
          backend("healthy", async () => ({ content: "ok" }))
        ),
      }
    );

    assert.equal(result.ok, true);
    assert.equal(result.backend, "healthy");
    assert.equal(result.attempts[0].code, "unavailable");
  } finally {
    clearTimeout(keepAlive);
  }
});

test("runChannel rejects an unroutable target without calling any backend", async () => {
  const result = await runChannel({ target: "plain words" }, { channels: [] });
  assert.equal(result.ok, false);
  assert.equal(result.errorCode, "invalid_target");
  assert.equal(result.channel, null);
});

test("getChannelStatus reports each backend and marks a channel usable when one is ready", async () => {
  const status = await getChannelStatus([
    {
      id: "reddit",
      label: "Reddit",
      description: "test",
      backends: [
        backend("api", async () => ({}), {
          probe: async () => ({ status: "needs_setup", detail: "No keys.", fix: "Set keys." }),
        }),
        backend("public", async () => ({})),
      ],
    },
    {
      id: "github",
      label: "GitHub",
      description: "test",
      backends: [
        backend("api", async () => ({}), {
          probe: async () => {
            throw new Error("boom");
          },
        }),
      ],
    },
  ]);

  assert.equal(status[0].usable, true);
  assert.equal(status[0].backends[0].status, "needs_setup");
  assert.equal(status[0].backends[0].fix, "Set keys.");
  assert.equal(status[1].usable, false);
  assert.equal(status[1].backends[0].status, "unavailable");
  assert.equal(status[1].backends[0].detail, "boom");
});
