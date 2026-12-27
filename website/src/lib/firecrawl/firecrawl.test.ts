import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
  getFirecrawlBaseUrl,
  getFirecrawlApiKey,
  isFirecrawlConfigured,
} from "./client";
import {
  closeFirecrawlSession,
  createFirecrawlInteractSession,
  createFirecrawlSession,
} from "./firecrawlSessionManager";
import {
  deleteSession,
  readSession,
  writeSession,
} from "@/lib/browser-use/session-store";

describe("Firecrawl Client Config", () => {
  test("getFirecrawlBaseUrl returns default URL when env is unset", () => {
    const originalUrl = process.env.FIRECRAWL_API_URL;
    delete process.env.FIRECRAWL_API_URL;
    assert.equal(getFirecrawlBaseUrl(), "https://api.firecrawl.dev");
    if (originalUrl) process.env.FIRECRAWL_API_URL = originalUrl;
  });

  test("getFirecrawlBaseUrl returns custom URL when env is set", () => {
    const originalUrl = process.env.FIRECRAWL_API_URL;
    process.env.FIRECRAWL_API_URL = "https://custom-firecrawl.example.com/";
    assert.equal(getFirecrawlBaseUrl(), "https://custom-firecrawl.example.com");
    if (originalUrl) process.env.FIRECRAWL_API_URL = originalUrl;
    else delete process.env.FIRECRAWL_API_URL;
  });

  test("isFirecrawlConfigured checks key or custom URL presence", () => {
    const originalKey = process.env.FIRECRAWL_API_KEY;
    const originalUrl = process.env.FIRECRAWL_API_URL;
    delete process.env.FIRECRAWL_API_KEY;
    delete process.env.FIRECRAWL_API_URL;

    assert.equal(isFirecrawlConfigured(), false);

    process.env.FIRECRAWL_API_KEY = "test_key_123";
    assert.equal(isFirecrawlConfigured(), true);
    assert.equal(getFirecrawlApiKey(), "test_key_123");

    if (originalKey) process.env.FIRECRAWL_API_KEY = originalKey;
    else delete process.env.FIRECRAWL_API_KEY;

    if (originalUrl) process.env.FIRECRAWL_API_URL = originalUrl;
    else delete process.env.FIRECRAWL_API_URL;
  });
});

describe("Firecrawl Session Manager Adapter", () => {
  test("failed navigation closes the remote browser and never records a successful page open", async () => {
    const originalFetch = global.fetch;
    const originalKey = process.env.FIRECRAWL_API_KEY;
    const originalUrl = process.env.FIRECRAWL_API_URL;
    process.env.FIRECRAWL_API_KEY = "test-only";
    delete process.env.FIRECRAWL_API_URL;
    try {
      for (const navigation of [
        { success: false, error: "Navigation unavailable." },
        { success: true, exitCode: 1, stderr: "Page timed out." },
        { success: true, exitCode: 0, stdout: "No page evidence." },
      ]) {
        const sessionId = `navigation_failure_${process.pid}_${Date.now()}`;
        const requests: string[] = [];
        global.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
          const url = String(input);
          requests.push(`${init?.method} ${new URL(url).pathname}`);
          if (url.endsWith("/execute")) return Response.json(navigation);
          if (init?.method === "DELETE") return Response.json({ success: true });
          return Response.json({ success: true, id: sessionId, liveViewUrl: "https://liveview.firecrawl.dev/test" });
        }) as typeof fetch;

        const result = await createFirecrawlInteractSession("Open Instagram", "browser-owner", { strategy: "open-only" });
        assert.equal(result.ok, false);
        assert.equal(result.status, "failed");
        assert.ok(result.error);
        assert.equal(readSession(`fc_${sessionId}`), null);
        assert.deepEqual(requests, ["POST /v2/interact", `POST /v2/interact/${sessionId}/execute`, `DELETE /v2/interact/${sessionId}`]);
      }
    } finally {
      global.fetch = originalFetch;
      if (originalKey === undefined) delete process.env.FIRECRAWL_API_KEY;
      else process.env.FIRECRAWL_API_KEY = originalKey;
      if (originalUrl === undefined) delete process.env.FIRECRAWL_API_URL;
      else process.env.FIRECRAWL_API_URL = originalUrl;
    }
  });

  test("returns structured error when Firecrawl is unconfigured", async () => {
    const originalKey = process.env.FIRECRAWL_API_KEY;
    const originalUrl = process.env.FIRECRAWL_API_URL;
    delete process.env.FIRECRAWL_API_KEY;
    delete process.env.FIRECRAWL_API_URL;

    const result = await createFirecrawlSession("Scrape https://example.com", "user_123");
    assert.equal(result.ok, false);
    assert.equal(result.connectionMethod, "firecrawl");
    assert.ok(result.error?.includes("Firecrawl is not configured"));

    if (originalKey) process.env.FIRECRAWL_API_KEY = originalKey;
    if (originalUrl) process.env.FIRECRAWL_API_URL = originalUrl;
  });

  test("closes a completed scrape locally without calling a remote browser endpoint", async () => {
    const sessionId =
      "fc_open_only_cleanup_" + process.pid + "_" + Date.now();
    const originalFetch = global.fetch;
    global.fetch = (async () => {
      throw new Error("A completed scrape must not call the remote close endpoint.");
    }) as typeof fetch;

    try {
      writeSession({
        id: sessionId,
        task: "Open https://example.com/ only.",
        createdAt: Date.now(),
        userId: "canary-user",
        strategy: "open-only",
        connectionMethod: "firecrawl",
        connectionStatus: "connected",
        stdout: ["Firecrawl scrape completed."],
        stderr: [],
        isRunning: false,
        status: "completed",
      });

      assert.deepEqual(await closeFirecrawlSession(sessionId), { ok: true });
      assert.equal(readSession(sessionId), null);
    } finally {
      global.fetch = originalFetch;
      deleteSession(sessionId);
    }
  });
});
