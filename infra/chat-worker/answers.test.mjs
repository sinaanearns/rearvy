import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { AccountWork } from "./work.ts";
import { startAnswer, recoverAnswers, discardAnswer } from "./answers.ts";
import { HistoryError } from "./history.ts";

const question =
  "Take your time and research, compare and verify three alternatives.";
const input = { question, messages: [{ role: "user", content: question }] };
function fixture(
  t,
  run = async (_model, { messages }) => ({
    response: messages.length === 1 ? "first draft" : "final answer",
  }),
) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  let scheduled = 0;
  const storage = {
    sql: { exec: (query, ...args) => db.prepare(query).all(...args) },
    transactionSync: (fn) => fn(),
    setAlarm: async (at) => {
      scheduled = at;
    },
  };
  const boot = () =>
    new AccountWork({ storage, id: "a".repeat(64) }, { AI: { run } });
  let actor = boot();
  const account = { fetch: (req) => actor.fetch(req) };
  const request = (query = "", body) =>
    account.fetch(
      new Request(
        "https://local/internal/answers" + query,
        body ? { method: "POST", body: JSON.stringify(body) } : {},
      ),
    );
  const saved = [];
  const history = {
    checkProject: async () => {},
    owned: async () => ({}),
    save: async (...args) => saved.push(args),
  };
  return {
    account,
    history,
    saved,
    request,
    alarm: () => actor.alarm(),
    restart: () => {
      actor = boot();
    },
    scheduled: () => scheduled,
    usage: async () =>
      (
        await (
          await account.fetch(
            new Request("https://local/internal/daily-chat-usage"),
          )
        ).json()
      ).used,
  };
}

test("durable draft resumes after restart, is private, and charges once", async (t) => {
  const f = fixture(t),
    other = fixture(t);
  const { id, deadline } = await (await f.request("", input)).json();
  assert.ok(deadline - Date.now() <= 600000 && deadline - Date.now() > 599000);
  assert.equal((await f.request("", input)).status, 409);
  assert.equal((await other.request("?id=" + id)).status, 410);
  await f.alarm();
  assert.equal((await f.request("?id=" + id)).status, 202);
  assert.deepEqual(await (await f.request()).json(), []);
  f.restart();
  await f.alarm();
  await f.alarm();
  assert.equal(await f.usage(), 1);
  assert.equal(await other.usage(), 0);
  await recoverAnswers(f.account, f.history);
  await recoverAnswers(f.account, f.history);
  assert.equal(f.saved.length, 1);
  assert.equal(f.saved[0][2], "final answer");
  assert.equal(f.saved[0][6], "edge_" + id);
  assert.equal((await (await f.request("?id=" + id)).json()).delivered, true);
});

test("normal SSE returns the reviewed answer without waiting out the budget", async (t) => {
  const f = fixture(t);
  const res = await startAnswer(f.account, f.history, input, new Headers());
  const output = res.text();
  await f.alarm();
  await f.alarm();
  const body = await output;
  assert.match(body, /final answer/);
  assert.doesNotMatch(body, /first draft/);
  assert.match(body, /\[DONE\]/);
  assert.equal(f.saved.length, 1);
});

test("stopping a job during inference discards the late result", async (t) => {
  let resolve;
  const f = fixture(
    t,
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const { id } = await (await f.request("", input)).json();
  const run = f.alarm();
  await discardAnswer(f.account, id);
  resolve({ response: "late draft" });
  await run;
  assert.equal((await f.request("?id=" + id)).status, 410);
  assert.equal(await f.usage(), 0);
});

test("the ten minute deadline bounds a hung review and preserves the usable draft", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000000 });
  const f = fixture(t, async (_, { messages }) =>
    messages.length === 1
      ? { response: "useful draft" }
      : new Promise(() => {}),
  );
  const { deadline, id } = await (await f.request("", input)).json();
  await f.alarm();
  t.mock.timers.tick(40000);
  const pending = f.alarm();
  t.mock.timers.tick(560000);
  await pending;
  assert.equal(Date.now(), deadline);
  assert.equal(
    (await (await f.request("?id=" + id)).json()).answer,
    "useful draft",
  );
  t.mock.timers.tick(86400001);
  await f.alarm();
  assert.equal((await f.request("?id=" + id)).status, 410);
});

test("a deleted conversation is never recreated on reconnect", async (t) => {
  const f = fixture(t);
  await f.request("", { ...input, chatId: "old" });
  await f.alarm();
  await f.alarm();
  f.history.owned = async () => {
    throw new HistoryError(404);
  };
  await recoverAnswers(f.account, f.history);
  assert.equal(f.saved.length, 0);
  assert.deepEqual(await (await f.request()).json(), []);
});
