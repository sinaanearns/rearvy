import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
const isolated =
  process.env.FIREBASE_PROJECT_ID === "demo-rearvy-staffing" &&
  /^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || "");

test("broker authorization is limited to paper, and snapshots only read status and positions", async () => {
  const { authorizeUrl, paperSnapshot } = await import("./alpaca");
  const url = new URL(
    authorizeUrl(
      "client",
      "http://localhost:3000/api/integrations/alpaca/callback",
      "state",
    ),
  );
  assert.equal(url.searchParams.get("env"), "paper");
  assert.equal(url.searchParams.has("scope"), false);
  const paths: string[] = [];
  const snapshot = await paperSnapshot("test", async (url, init) => {
    assert.equal(init?.method, "GET");
    assert.equal(init?.redirect, "error");
    const u = new URL(String(url));
    assert.equal(u.origin, "https://paper-api.alpaca.markets");
    paths.push(u.pathname);
    return Response.json(
      u.pathname.endsWith("account")
        ? { status: "ACTIVE", account_number: "private" }
        : [{ symbol: "ACME", qty: "5", side: "long", cost_basis: "private" }],
    );
  });
  assert.deepEqual(paths, ["/v2/account", "/v2/positions"]);
  assert.deepEqual(snapshot, {
    status: "ACTIVE",
    positions: [{ symbol: "ACME", qty: "5", side: "long" }],
  });
  await assert.rejects(
    paperSnapshot("test", async () => new Response(null, { status: 403 })),
  );
});

test("app probes check responses and return no account data", async () => {
  const { probe } = await import("./connections");
  for (const provider of [
    "gmail",
    "google_calendar",
    "excel",
    "google_drive",
  ] as const) {
    assert.match(
      await probe(
        provider,
        "test",
        async () => new Response(null, { status: 401 }),
      ),
      /Reconnect/,
    );
    assert.match(
      await probe(provider, "test", async () => Response.json({})),
      /Unexpected/,
    );
    const result = await probe(provider, "test", async (url, init) => {
      assert.equal(init?.method, "GET");
      assert.equal(init?.redirect, "error");
      return Response.json(
        String(url).includes("sheets.googleapis")
          ? { spreadsheetId: "private" }
          : {
              kind: "calendar#events",
              driveType: "business",
              messagesTotal: 0,
              files: [{ id: "private" }],
            },
      );
    });
    assert.match(result, /verified|reachable/);
    assert.doesNotMatch(result, /private/);
  }
});
test(
  "paper token exchange, encrypted storage and private Chat receipts",
  { skip: !isolated },
  async (t) => {
    const { adminDb } = await import("../firebase/admin");
    const { actor, digest } = await import("../manpower/store");
    const { staffing } = await import("../manpower/service");
    const { linkPaperAccount, getPaperToken } = await import("./alpaca");
    const uid = randomUUID();
    const old = { ...process.env };
    t.after(() => {
      for (const k of [
        "ALPACA_CLIENT_ID",
        "ALPACA_CLIENT_SECRET",
        "NEXT_PUBLIC_APP_URL",
        "INTEGRATION_ENCRYPTION_KEY",
      ])
        if (old[k] === undefined) delete process.env[k];
        else process.env[k] = old[k];
    });
    process.env.ALPACA_CLIENT_ID = "client";
    process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
    process.env.ALPACA_CLIENT_SECRET = randomUUID();
    process.env.INTEGRATION_ENCRYPTION_KEY = randomBytes(32).toString("hex");
    const token = randomUUID();
    let scope = "trading";
    t.mock.method(
      globalThis,
      "fetch",
      async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input) === "https://api.alpaca.markets/oauth/token") {
          assert.equal(init?.method, "POST");
          return Response.json({ access_token: token, scope });
        }
        assert.equal(init?.method, "GET");
        assert.match(
          String(input),
          /^https:\/\/paper-api\.alpaca\.markets\/v2\/(account|positions)$/,
        );
        return Response.json(
          String(input).endsWith("account") ? { status: "ACTIVE" } : [],
        );
      },
    );
    await assert.rejects(linkPaperAccount(uid, "test"));
    assert.equal(await getPaperToken(uid), null);
    scope = "";
    await linkPaperAccount(uid, "test");
    const stored = await adminDb
      .collection("privatePaperBrokers")
      .doc(digest(uid))
      .get();
    assert.ok(!JSON.stringify(stored.data()).includes(token));
    assert.equal(await getPaperToken(randomUUID()), null);
    const user = await actor({ uid, email: null });
    for (const prompt of ["/broker", "/broker buy ACME", "/checkapps"]) {
      const id = randomUUID();
      await staffing(user, { action: "run", id, prompt });
      const result = await (
        await staffing(user, { action: "result", id })
      ).json();
      assert.ok(!JSON.stringify(result).includes(token));
      if (prompt === "/broker")
        assert.match(result.text, /ACTIVE.*0 open positions/);
      else if (prompt === "/checkapps") assert.equal(result.grid.length, 4);
      else assert.match(result.text, /Trading is disabled/);
    }
  },
);
