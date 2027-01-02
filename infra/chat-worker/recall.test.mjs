import { test } from "node:test";
import assert from "node:assert/strict";
import { RecallHistory } from "./recall.ts";
import { root } from "./history.ts";
const str = (stringValue) => ({ stringValue });
const old = "2026-10-02T12:00:00Z",
  recent = "2026-12-28T09:00:00Z";
function fixture() {
  const uid = crypto.randomUUID();
  const chat = (id, extra = {}) => ({
    name: root + "/chats/" + id,
    fields: { user_id: str(uid), title: str("Private"), ...extra },
    updateTime: recent,
  });
  const docs = [
    chat("edge_a"),
    chat("legacy"),
    chat("shared", {
      participant_ids: { arrayValue: { values: [str(uid), str("other")] } },
    }),
    chat("group", { is_group: { booleanValue: true } }),
    chat("project", { project_id: str("private") }),
    chat("tenant", { tenant_id: str("other") }),
    chat("other", { user_id: str("someone") }),
  ];
  const turn = (id, q, a, date) => ({
    name: docs[0].name + "/text_turns/" + id,
    fields: {
      question: str(q),
      answer: str(a),
      created_at: { timestampValue: date },
    },
    updateTime: date,
  });
  const turns = [
    turn("a", "Count our employees", "Three coworkers", old),
    turn("b", "I prefer short answers", "OK", old),
    turn("c", "Actually, I prefer detailed answers", "OK", recent),
    turn("d", "Call me Ava", "OK", old),
    turn("e", "My name is Nora", "OK", recent),
    turn("f", "What were we working on months ago?", "Repeated query", recent),
    turn("g", "API key is confidential", "Hidden", old),
  ];
  const messages = [
    {
      name: root + "/messages/m1",
      fields: {
        chat_id: str("legacy"),
        role: str("user"),
        content: str("Draft our pitch deck"),
        created_at: { timestampValue: old },
      },
      updateTime: old,
    },
  ];
  const queries = [];
  class Mock extends RecallHistory {
    async request(path, body) {
      if (!body) {
        const result = [...docs, ...turns, ...messages].find(
          (d) => d.name === root + path,
        );
        assert.ok(result, path);
        return result;
      }
      const q = body.structuredQuery;
      const collection = q.from[0].collectionId;
      queries.push(collection);
      if (collection === "chats")
        assert.equal(q.where.fieldFilter.value.stringValue, uid);
      if (collection === "messages")
        assert.equal(q.where.fieldFilter.value.stringValue, "legacy");
      if (collection === "text_turns")
        assert.ok(
          ["/chats/edge_a:runQuery", "/chats/legacy:runQuery"].includes(path),
        );
      const data =
        collection === "chats"
          ? docs
          : collection === "messages"
            ? messages
            : path.includes("edge_a")
              ? turns
              : [];
      const start = q.startAt
        ? data.findIndex((d) => d.name === q.startAt.values[0].referenceValue) +
          1
        : 0;
      return data
        .slice(start, start + q.limit)
        .map((document) => ({ document }));
    }
  }
  return { history: new Mock(uid, "unused"), queries, docs, turns, turn };
}
test("blind dated recall, legacy paraphrases and warm index authorization", async (t) => {
  t.mock.method(Date, "now", () => Date.UTC(2027, 0, 1));
  const { history, queries, docs } = fixture();
  const ask = async (q) => (await history.recall(q, null))?.context;
  const answer = await ask("What were we working on months ago?");
  assert.match(answer, /Three coworkers/);
  assert.doesNotMatch(answer, /Repeated query|Hidden/);
  queries.length = 0;
  assert.match(
    await ask("What did we discuss about fundraising?"),
    /pitch deck/,
  );
  assert.match(
    await ask("What did we discuss about headcount?"),
    /Three coworkers/,
  );
  assert.deepEqual(queries, ["chats", "chats"]);
  docs[0].fields.invite_code = str("shared");
  assert.doesNotMatch(
    await ask("What did we discuss about headcount?"),
    /Three coworkers/,
  );
  assert.equal(await history.recall("What is my name?", docs[0]), undefined);
});
test("newest corrections win and fresh starts do not load history", async () => {
  const { history, queries } = fixture();
  assert.equal(
    await history.recall("Start fresh on staffing", null),
    undefined,
  );
  assert.equal(queries.length, 0);
  assert.equal(
    (
      await history.recall(
        "What is my name?",
        null,
        undefined,
        "UTC",
        "Account",
      )
    ).reply,
    "Your name is Nora.",
  );
  const reply = await history.recall("Describe our funding", null);
  assert.match(reply.context, /detailed answers/);
  assert.doesNotMatch(reply.context, /short answers/);
});
test("pagination reaches a match beyond the first 100 and rejects a removed source", async () => {
  const { history, turns, turn } = fixture();
  for (let i = 0; i < 110; i++)
    turns.push(turn("r" + i, "Prepare a report", "ready", old));
  turns.push(turn("z", "Explain saffron", "A spice", old));
  const ask = async () =>
    (await history.recall("What did we discuss about saffron?", null)).context;
  assert.match(await ask(), /A spice/);
  turns.at(-1).fields.is_deleted = { booleanValue: true };
  assert.doesNotMatch(await ask(), /A spice/);
});
test("exact vector scan finds a semantic-only passage and reuses SQLite vectors", async (t) => {
  const { DatabaseSync } = await import("node:sqlite");
  const { history, docs, turn, turns, queries } = fixture();
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const store = {
    sql: { exec: (sql, ...args) => db.prepare(sql).all(...args) },
    transactionSync: (fn) => fn(),
  };
  const { dimensions, encode, passages } = await import("./vectors.ts");
  const ai = {
    run: async (model, { text }) => ({
      data: text.map((s) => {
        const arr = new Array(dimensions).fill(0);
        arr[/orchard|fruit trees/.test(s) ? 1 : 2] = 3;
        return arr;
      }),
    }),
  };
  const query = (await encode(ai, ["fruit trees"]))[0];
  turns.push(
    turn(
      "z",
      "Please inspect " + "moss ".repeat(350) + "the orchard",
      "Ready",
      old,
    ),
  );
  assert.ok(passages(turns.at(-1).fields.question.stringValue).length > 2);
  const score = async () =>
    (await history.scoreBatch([docs[0]], ["fruit"], query, ai, store))
      .groups[0];
  const rows = await score();
  const hit = rows.find((r) => r.id === "z" && r.role === "user");
  assert.equal(hit.similarity, 1);
  assert.ok(hit.offset > 0);
  assert.deepEqual(hit.words, [""]);
  queries.length = 0;
  assert.deepEqual(await score(), rows);
  assert.equal(queries.length, 0);
  docs[0].updateTime = "2027-01-02T12:00:00Z";
  turns.pop();
  assert.ok(!(await score()).some((r) => r.id === "z"));
  await assert.rejects(() =>
    history.scoreBatch([docs[2]], [], query, ai, store),
  );
  await assert.rejects(() =>
    encode({ run: async () => ({ data: [[0, 0]] }) }, ["x"]),
  );
});

test("semantic recall ranks original work above a later unsuccessful recap", async () => {
  const { semanticQuery } = await import("./recall.ts");
  assert.equal(
    semanticQuery("What did we discuss about orchard yields?"),
    "orchard yields?",
  );
  const { history, docs, turns, turn } = fixture();
  docs[0].fields.title = str("What did we discuss about financing?");
  turns.push(
    turn(
      "z",
      "What did we discuss about financing?",
      "No matching conversation was found.",
      recent,
    ),
  );
  const ai = { run: async () => ({ data: [Array(768).fill(1)] }) };
  const target = {
    fetch: async (request) => {
      const { docs: batch } = await request.json();
      return Response.json({
        complete: true,
        groups: batch.map((d) =>
          d.name.endsWith("legacy")
            ? [
                {
                  id: "m1",
                  role: "user",
                  time: Date.parse(old),
                  words: [""],
                  similarity: 0.59,
                },
              ]
            : [
                {
                  id: "z",
                  paired: true,
                  role: "user",
                  time: Date.parse(recent),
                  words: ["financing"],
                  similarity: 1,
                },
                {
                  id: "z",
                  paired: true,
                  role: "assistant",
                  time: Date.parse(recent),
                  words: [""],
                  similarity: 0.83,
                },
              ],
        ),
      });
    },
  };
  const result = await history.recall(
    "What did we discuss about financing?",
    null,
    undefined,
    "UTC",
    undefined,
    { ai, target, authorization: "unused" },
  );
  assert.equal(result.mode, "vector-semantic");
  assert.match(result.context, /pitch deck/);
  assert.doesNotMatch(result.context, /No matching/);
});

test("work handoffs and occupation labels outrank generic AI chatter", async () => {
  const { terms, rank } = await import(
    "../../website/src/lib/chat/history-language.ts"
  );
  const { semanticQuery } = await import("./recall.ts");
  const query = "Which professions can we delegate?";
  assert.match(semanticQuery(query), /employee roles/);
  const rows = [
    "AI automation for video editing",
    "Can a teammate take over the job description?",
  ].map((text, i) => ({
    id: String(i),
    role: "user",
    words: terms(text),
    time: i + 1,
    similarity: i ? 0.59 : 0.71,
  }));
  assert.equal(
    rank(rows, { score: 0 }, [...terms(query)], false, false, undefined, true)
      .rows[0].id,
    "1",
  );
});

test("history context separates the human request from the assistant response", async () => {
  const { history } = fixture();
  const { context } = await history.recall(
    "What did we say about headcount?",
    null,
  );
  const [source] = JSON.parse(context).matches;
  assert.equal(source.userRequest, "Count our employees");
  assert.deepEqual(source.assistantReplies, ["Three coworkers"]);
});
