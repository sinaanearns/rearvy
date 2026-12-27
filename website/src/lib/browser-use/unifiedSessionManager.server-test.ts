import assert from "node:assert/strict";
import test from "node:test";
import {
  closeUnifiedBrowserSession,
  createUnifiedBrowserSession,
  sendCommandToUnifiedBrowserSession,
} from "./unifiedSessionManager";
import { deleteSession, writeSession } from "./session-store";

test("opening Instagram navigates a live browser instead of sending it to the scraper", async () => {
  const sessionId = `browser_open_${process.pid}_${Date.now()}`;
  const originalFetch = global.fetch;
  const originalKey = process.env.FIRECRAWL_API_KEY;
  const originalUrl = process.env.FIRECRAWL_API_URL;
  process.env.FIRECRAWL_API_KEY = "test-only";
  delete process.env.FIRECRAWL_API_URL;
  const requests: string[] = [];
  global.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    requests.push(`${init?.method} ${new URL(url).pathname}`);
    if (url.endsWith("/v2/scrape")) {
      return Response.json({ error: "We do not support this site." }, { status: 403 });
    }
    if (url.endsWith("/execute")) {
      const body = JSON.parse(String(init?.body));
      assert.match(body.code, /https:\/\/www\.instagram\.com/);
      return Response.json({ success: true, exitCode: 0, stdout: JSON.stringify({ url: "https://www.instagram.com/", title: "Instagram" }) });
    }
    if (init?.method === "DELETE") return Response.json({ success: true });
    return Response.json({ success: true, id: sessionId, liveViewUrl: "https://liveview.firecrawl.dev/test", interactiveLiveViewUrl: "https://liveview.firecrawl.dev/test-interactive" });
  }) as typeof fetch;

  try {
    const result = await createUnifiedBrowserSession("Open Instagram at https://www.instagram.com.", "browser-owner", { strategy: "open-only" });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.status, "completed");
    assert.equal(result.currentUrl, "https://www.instagram.com/");
    assert.equal(result.title, "Instagram");
    assert.ok((result.session as { liveViewUrl?: string }).liveViewUrl);
    await closeUnifiedBrowserSession({ sessionId: result.id, userId: "browser-owner" });
    assert.deepEqual(requests, ["POST /v2/interact", `POST /v2/interact/${sessionId}/execute`, `DELETE /v2/interact/${sessionId}`]);
  } finally {
    global.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.FIRECRAWL_API_KEY;
    else process.env.FIRECRAWL_API_KEY = originalKey;
    if (originalUrl === undefined) delete process.env.FIRECRAWL_API_URL;
    else process.env.FIRECRAWL_API_URL = originalUrl;
    deleteSession(`fc_${sessionId}`);
  }
});

test("Firecrawl session commands and close actions require the session owner", async () => {
  const sessionId = `fc_unified_ownership_${process.pid}_${Date.now()}`;
  const originalFetch = global.fetch;
  let fetchCalls = 0;
  global.fetch = (async () => {
    fetchCalls += 1;
    throw new Error("Unauthorized requests must not reach Firecrawl.");
  }) as typeof fetch;

  try {
    writeSession({
      id: sessionId,
      task: "Open https://example.com/ only.",
      createdAt: Date.now(),
      userId: "browser-owner",
      strategy: "goal-seeking",
      connectionMethod: "firecrawl",
      connectionStatus: "connected",
      stdout: [],
      stderr: [],
      isRunning: true,
      status: "running",
    });

    assert.deepEqual(
      await sendCommandToUnifiedBrowserSession({
        sessionId,
        userId: "another-user",
        command: "await page.title()",
      }),
      { ok: false, error: "Unauthorized.", code: 403 }
    );
    assert.deepEqual(
      await closeUnifiedBrowserSession({
        sessionId,
        userId: "another-user",
      }),
      { ok: false, error: "Unauthorized.", code: 403 }
    );
    assert.equal(fetchCalls, 0);
  } finally {
    global.fetch = originalFetch;
    deleteSession(sessionId);
  }
});
