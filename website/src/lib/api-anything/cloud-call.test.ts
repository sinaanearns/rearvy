import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import os from "node:os";
import test from "node:test";

import { cloudCallWebApi } from "./cloud-call";
import { parseWebApiSite } from "./spec";
import { fixtureSpec, startSearchFixture } from "./test-fixtures";

async function homes() {
  return (await readdir(os.tmpdir())).filter((name) => name.startsWith("rearvy-webapi-"));
}

test("a cloud call replays a learned operation over plain HTTP and keeps the refreshed cookie", async () => {
  const fixture = await startSearchFixture();
  const before = new Set(await homes());
  try {
    const output = await cloudCallWebApi({
      site: "fixture",
      op: "search",
      args: { q: "otters" },
      learnedSpec: parseWebApiSite(fixtureSpec(fixture.origin)),
      sessionText: null,
    });

    assert.equal(output.result.ok, true, JSON.stringify(output.result));
    assert.equal(output.result.tier, 1);
    assert.deepEqual(output.result.data, [
      { title: "Result for otters", id: "item-1" },
      { title: "More otters", id: "item-2" },
    ]);
    assert.equal(fixture.requests.at(-1)?.url, "/api/search?q=otters");

    // The site set a cookie, so the jar came back to be stored (encrypted) for the next call.
    assert.ok(output.sessionText, "the refreshed session is returned");
    assert.match(output.sessionText ?? "", /refreshed-session-value-123/);
    assert.equal(output.healedSpec, null);

    // The private home is gone: no owner's cookies are left on the server's disk.
    const leftover = (await homes()).filter((name) => !before.has(name));
    assert.deepEqual(leftover, []);
  } finally {
    await fixture.close();
  }
});

test("a cloud call sends the stored session's cookies", async () => {
  const fixture = await startSearchFixture();
  try {
    const session = {
      cookies: [
        {
          name: "fixture_session",
          value: "stored-session-value-456",
          domain: "127.0.0.1",
          path: "/",
          expires: -1,
          httpOnly: true,
          secure: false,
          sameSite: "Lax",
        },
      ],
      values: {},
      updatedAt: "2026-10-09T00:00:00.000Z",
    };
    const output = await cloudCallWebApi({
      site: "fixture",
      op: "search",
      args: { q: "badgers" },
      learnedSpec: parseWebApiSite(fixtureSpec(fixture.origin)),
      sessionText: JSON.stringify(session),
    });
    assert.equal(output.result.ok, true, JSON.stringify(output.result));
    assert.match(fixture.requests.at(-1)?.cookie ?? "", /fixture_session=stored-session-value-456/);
  } finally {
    await fixture.close();
  }
});

test("an unknown argument is refused before anything is sent", async () => {
  const fixture = await startSearchFixture();
  try {
    const output = await cloudCallWebApi({
      site: "fixture",
      op: "search",
      args: { query: "otters" },
      learnedSpec: parseWebApiSite(fixtureSpec(fixture.origin)),
      sessionText: null,
    });
    assert.equal(output.result.ok, false);
    assert.equal(output.result.class, "input");
    assert.equal(fixture.requests.length, 0);
  } finally {
    await fixture.close();
  }
});

test("bundled sites resolve without a learned spec", async () => {
  // No network: --dry is CLI-only, so ask for an operation that does not exist instead.
  const output = await cloudCallWebApi({
    site: "hacker-news",
    op: "noSuchOperation",
    args: {},
    learnedSpec: null,
    sessionText: null,
  });
  assert.equal(output.result.ok, false);
  assert.equal(output.result.class, "input");
  assert.match(output.result.reason ?? "", /noSuchOperation|no op|operation/i);
});
