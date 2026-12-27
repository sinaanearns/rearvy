import assert from "node:assert/strict";
import test from "node:test";

import { runWebApiDesktopLoop, type WebApiDesktopJob } from "./desktop-worker";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

test("the desktop loop claims a job, runs it through Electron and posts the outcome", async () => {
  const controller = new AbortController();
  const job: WebApiDesktopJob = { id: "wapij_" + "a".repeat(24), kind: "call", input: { site: "x", op: "getUser" }, sync: null };
  const posts: Array<{ auth: string | null; body: Record<string, unknown> }> = [];
  let polls = 0;
  const ran: unknown[] = [];

  await runWebApiDesktopLoop({
    signal: controller.signal,
    getAuth: async () => ({ userId: "owner-a", token: `token-${polls}` }),
    bridge: {
      run: async (request) => {
        ran.push(request);
        return { ok: true, result: { ok: true, class: "ok", tier: 2 }, sync: { site: "x", spec: null, sessionText: "{}" } };
      },
    },
    sleep: async () => undefined,
    fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "POST") {
        posts.push({ auth: new Headers(init.headers).get("authorization"), body: JSON.parse(String(init.body)) });
        controller.abort();
        return jsonResponse({ ok: true });
      }
      polls += 1;
      assert.match(url, /^\/api\/web-apis\/desktop\/jobs\?waitMs=50000/);
      return jsonResponse({ job: polls === 1 ? null : job });
    }) as typeof fetch,
  });

  assert.equal(polls, 2, "an empty poll is followed by another");
  assert.deepEqual(ran, [{ userId: "owner-a", job }]);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].body.jobId, job.id);
  assert.equal(posts[0].body.ok, true);
  assert.deepEqual(posts[0].body.sync, { site: "x", spec: null, sessionText: "{}" });
  // The result is posted with a token fetched after the job ran (a sign-in can outlast one).
  assert.equal(posts[0].auth, "Bearer token-2");
});

test("a failed run is reported without sync data, and a signed-out window does not poll", async () => {
  const controller = new AbortController();
  const posts: Array<Record<string, unknown>> = [];
  let signedIn = false;
  let polls = 0;
  let sleeps = 0;

  await runWebApiDesktopLoop({
    signal: controller.signal,
    getAuth: async () => (signedIn ? { userId: "owner-a", token: "t" } : null),
    bridge: {
      run: async () => ({ ok: false, error: "Chrome is not installed.", sync: { site: "x", spec: {}, sessionText: "{}" } }),
    },
    sleep: async () => {
      sleeps += 1;
      signedIn = true;
    },
    fetchImpl: (async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") {
        posts.push(JSON.parse(String(init.body)));
        controller.abort();
        return jsonResponse({ ok: true });
      }
      polls += 1;
      return jsonResponse({ job: { id: "wapij_" + "b".repeat(24), kind: "login", input: { site: "x" }, sync: null } });
    }) as typeof fetch,
  });

  assert.equal(sleeps, 1, "waited while signed out");
  assert.equal(polls, 1);
  assert.equal(posts[0].ok, false);
  assert.equal(posts[0].error, "Chrome is not installed.");
  assert.equal(posts[0].sync, null);
});
