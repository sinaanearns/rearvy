import http from "node:http";
import type { AddressInfo } from "node:net";

/**
 * A tiny "site" for API Anything tests: GET /api/search?q=<text> answers JSON
 * items that echo the query, and sets a session cookie the way a real site
 * refreshes one.
 */
export async function startSearchFixture() {
  const requests: Array<{ url: string; cookie: string | undefined }> = [];
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://fixture.test");
    requests.push({ url: url.pathname + url.search, cookie: request.headers.cookie });
    if (url.pathname !== "/api/search") {
      response.writeHead(404, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: "not found" }));
      return;
    }
    const q = url.searchParams.get("q") ?? "";
    response.writeHead(200, {
      "content-type": "application/json; charset=utf-8",
      "set-cookie": "fixture_session=refreshed-session-value-123; Path=/; HttpOnly",
    });
    response.end(JSON.stringify({ items: [{ title: `Result for ${q}`, id: "item-1" }, { title: `More ${q}`, id: "item-2" }] }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const origin = `http://127.0.0.1:${port}`;
  return {
    origin,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** A learned spec for the fixture, in API Anything's format. */
export function fixtureSpec(origin: string, site = "fixture") {
  return {
    name: site,
    displayName: "Fixture",
    baseUrl: origin,
    description: "Test fixture.",
    operations: [
      {
        name: "search",
        description: "Search the fixture.",
        request: {
          method: "GET",
          url: `${origin}/api/search?q=kittens`,
          headers: { accept: "application/json" },
        },
        slots: [{ param: "q", at: ["query:q"] }],
        volatile: [],
        trigger: { url: `${origin}/search?q={q}` },
        match: { path: "/api/search" },
        response: {
          format: "json",
          contentType: "application/json; charset=utf-8",
          extract: "items",
          pick: ["title", "id"],
        },
        params: [{ name: "q", type: "string", required: true, example: "kittens" }],
        readOnly: true,
        minTier: 1,
        learnedLoggedIn: false,
        learnedAt: "2026-10-09T00:00:00.000Z",
      },
    ],
  };
}
