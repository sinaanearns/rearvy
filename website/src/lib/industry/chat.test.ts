import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { staffingIntent } from "../manpower/routing";
const isolated =
  process.env.FIREBASE_PROJECT_ID === "demo-rearvy-staffing" &&
  /^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || "");
async function workspace() {
  const { actor } = await import("../manpower/store");
  const { staffing } = await import("../manpower/service");
  const user = { uid: randomUUID(), email: null };
  async function read(id: string) {
    return (await staffing(await actor(user), { id, action: "result" })).json();
  }
  async function ask(prompt: string) {
    assert.ok(staffingIntent(prompt));
    const id = randomUUID();
    await staffing(await actor(user), { action: "run", id, prompt });
    return { id, ...(await read(id)) };
  }
  async function save(prompt: string) {
    const preview = await ask(prompt);
    assert.ok(preview.confirm);
    const confirm = "/manpower confirm " + preview.id;
    const result = await ask(confirm);
    await assert.rejects(ask(confirm));
    assert.equal(result.confirm, false);
    return result;
  }
  async function download(id: string) {
    const response = await staffing(await actor(user), {
      id,
      action: "download",
      format: "pdf",
    });
    return Buffer.from(await response.arrayBuffer());
  }
  return { read, ask, save, download };
}
test(
  "private CRM creates lead and property, ranks and proposes once",
  { skip: !isolated },
  async () => {
    const { save, ask } = await workspace();
    assert.match((await ask("/industries")).text, /\/commercial/);
    const other = await workspace();
    const lead = await save(
      "/estate lead Mira | rent | AED 95000 | Business Bay | 1",
    );
    const p = await save(
      "/estate property Bay One | rent | AED 90000 | apartment | Business Bay | Dubai | UAE | 1",
    );
    await assert.rejects(other.read(lead.id));
    const pair = lead.grid[0].id + " " + p.grid[0].id;
    assert.equal(
      (await ask("/estate match " + lead.grid[0].id)).grid[0].score,
      100,
    );
    const visit =
      "/estate viewing " + pair + " 2035-01-06T14:00:00+04:00 30 Asia/Dubai";
    await assert.rejects(ask(visit.replace("+04", "+01")));
    await save(visit);
    await assert.rejects(ask(visit));
    assert.equal((await ask("/estate list")).grid.length, 3);
    assert.equal((await other.ask("/estate list")).grid.length, 0);
  },
);

test(
  "commercial order lifecycle, stock protection, stale review and isolation",
  { skip: !isolated },
  async () => {
    const { ask, save, download } = await workspace();
    const purchase = await save(
      "/commercial purchase BOLT 20 AED 10 from Gulf Supply",
    );
    const receipt = "/commercial receive BOLT " + purchase.grid[0].id;
    const old = await ask(receipt);
    await save(receipt);
    await assert.rejects(ask(receipt));
    await assert.rejects(ask("/manpower confirm " + old.id));
    await assert.rejects(ask("/commercial purchase BOLT 1 USD 10 from Gulf"));
    const quote = await save("/commercial quote BOLT 5 AED 16 to City Works");
    const excess = await save("/commercial quote BOLT 25 AED 16 to City Works");
    await assert.rejects(ask("/commercial sell BOLT " + excess.grid[0].id));
    const invoice = await save("/commercial sell BOLT " + quote.grid[0].id);
    assert.match(invoice.pdf, /Subtotal AED 80.00/);
    assert.doesNotMatch(invoice.pdf, /profit|stock value/);
    assert.equal(
      (await download(invoice.id)).subarray(0, 5).toString(),
      "%PDF-",
    );
    await assert.rejects((await workspace()).download(invoice.id));
    await save("/commercial paid BOLT " + quote.grid[0].id);
    assert.match(
      (await ask("/commercial stock BOLT")).text,
      /15 in stock .*150.00 stock value .*30.00 gross profit/,
    );
    assert.equal((await ask("/commercial history BOLT")).grid.length, 6);
    await assert.rejects((await workspace()).ask("/commercial stock BOLT"));
  },
);

test(
  "paper positions use reviewed fills, reject stale orders and isolate wallets",
  { skip: !isolated },
  async () => {
    const { ask, save } = await workspace();
    const buy = "/paper buy ACME 10 USD 20";
    const stale = await ask(buy);
    await save(buy);
    await assert.rejects(ask("/manpower confirm " + stale.id));
    await assert.rejects(ask("/paper buy ACME 1 EUR 20"));
    await assert.rejects(ask("/paper sell ACME 11 USD 30"));
    await assert.rejects(ask("/paper buy ACME 1 USD 0.001"));
    await save("/paper sell ACME 4 USD 23");
    const position = await ask("/paper position ACME at 22");
    assert.match(position.text, /unrealized USD 12\.00/);
    assert.equal(position.grid[0].realized, "12.00");
    assert.equal((await ask("/paper history ACME")).grid.length, 2);
    assert.equal(
      (await (await workspace()).ask("/paper portfolio")).grid.length,
      0,
    );
    const preview = await ask("/paper sell ACME 6 USD 20");
    const concurrent = await Promise.allSettled(
      [1, 2].map(() => ask("/manpower confirm " + preview.id)),
    );
    assert.equal(concurrent.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal((await ask("/paper portfolio")).grid[0].units, 0);
  },
);
test("market reports provider candles and does not invent a quote during an outage", async (t) => {
  const { market } = await import("./financial");
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      chart: {
        result: [
          {
            timestamp: [1700000000],
            indicators: {
              quote: [{ open: [10], high: [12], low: [9], close: [11] }],
            },
          },
        ],
      },
    }),
  );
  const report = await market("AAPL H1");
  assert.equal(report.grid?.[0].close, 11);
  assert.match(report.text, /Yahoo Finance/);
  fetch.mock.mockImplementation(async () => new Response("", { status: 503 }));
  assert.match((await market("AAPL H1")).text, /unavailable/);
  await assert.rejects(market("../invalid H1"));
});
