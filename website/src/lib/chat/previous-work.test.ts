import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryFirestore } from "@/lib/work/agent/in-memory-firestore";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { memberTenant, soloTenant } from "@/lib/tenancy/context";
import { previousWork, privateThread } from "./previous-work";

function fixture() {
  const db = new InMemoryFirestore().asFirestore();
  const owner = { user_id: "me", participant_ids: ["me"] };
  const scope = {
    tenant: soloTenant("me"),
    chatId: "current",
    firstTurn: true,
  };
  async function add(
    id: string,
    title: string,
    day: number,
    extra: Record<string, unknown> = {},
  ) {
    const date = new Date(Date.UTC(2026, 11, day)).toISOString();
    await db
      .collection(COLLECTIONS.CHATS)
      .doc(id)
      .set({ ...owner, title, updated_at: date, ...extra });
    await db
      .collection(COLLECTIONS.MESSAGES)
      .doc(id)
      .set({
        role: "user",
        content: "Draft the " + title + " proposal",
        chat_id: id,
        created_at: date,
      });
  }
  return { db, add, scope, owner };
}
test("new chats resume the last work and retrieve an older matching topic", async () => {
  const { db, add, scope } = fixture();
  await add("launch", "Orchid launch", 1);
  await add("film", "Rearvy video", 2);
  await add("current", "Empty chat", 3);
  await db.collection(COLLECTIONS.MESSAGES).doc("reply").set({
    role: "assistant",
    chat_id: "film",
    content: "Storyboard drafted. The ending needs review.",
    created_at: "2026-12-02T01:00:00Z",
  });
  const ask = (query: string, firstTurn = true) =>
    previousWork(db, { ...scope, query, firstTurn });
  const context = await ask("What were we working on earlier?");
  assert.match(context, /ending needs review/);
  assert.doesNotMatch(context, /Orchid|Empty chat/);
  assert.match(await ask("Continue our Orchid launch proposal"), /Orchid/);
  assert.match(await ask("Revise the Orchid launch timeline"), /Orchid/);
  assert.match(
    await ask("What did we discuss in our previous chat about Orchid?", false),
    /Orchid/,
  );
  assert.equal(await ask("How do I cook rice?"), "");
  assert.equal(await ask("Continue", false), "");
  assert.equal(await ask("Start fresh on Orchid launch"), "");
  await db
    .collection(COLLECTIONS.CHATS)
    .doc("film")
    .set({ is_archived: true }, { merge: true });
  assert.match(await ask("Continue"), /Orchid/);
  await db.collection(COLLECTIONS.CHATS).doc("launch").delete();
  assert.equal(await ask("Continue"), "");
});
test("only the same private owner, tenant, role and project are eligible", async () => {
  const { db, add, scope, owner } = fixture();
  const excluded = [
    { user_id: "other" },
    { participant_ids: ["me", "other"] },
    { is_group: true },
    { is_archived: true },
    { invite_code: "abc" },
    { system_chat_type: "maria_voice" },
    { agent_id: "bot" },
    { is_deleted: true },
    { tenant_id: "elsewhere" },
  ];
  for (const [i, extra] of excluded.entries()) {
    assert.equal(privateThread({ ...owner, ...extra }, scope.tenant), false);
    await add("blocked" + i, "Hidden", i + 1, extra);
  }
  await add("project", "Launch", 11, { project_id: "one" });
  const query = "Where did we leave off?";
  assert.equal(await previousWork(db, { ...scope, query }), "");
  assert.match(
    await previousWork(db, { ...scope, query, projectId: "one" }),
    /Launch/,
  );
  const tenant = memberTenant("firm", "me", "employee");
  assert.equal(privateThread(owner, tenant), false);
  const business = { ...owner, tenant_id: "firm", tenant_kind: "business" };
  assert.equal(
    privateThread({ ...business, tenant_role: "owner" }, tenant),
    false,
  );
  assert.equal(
    privateThread({ ...business, tenant_role: "employee" }, tenant),
    true,
  );
});
test("history excludes credentials, unrelated senders and tool data, and caps the excerpt", async () => {
  const { db, add, scope } = fixture();
  await add("one", "Budget", 1);
  for (const [i, msg] of [
    {
      role: "assistant",
      content: "a".repeat(1600),
      parts: [{ type: "tool-result", result: "hidden" }],
    },
    { role: "tool", content: "hidden tool data" },
    { role: "user", content: "my password is hidden" },
    { role: "assistant", content: "hidden reply" },
    { role: "user", content: "hidden sender", sender_id: "other" },
    { role: "user", content: "Don't remember hidden facts" },
  ].entries()) {
    await db
      .collection(COLLECTIONS.MESSAGES)
      .doc("msg" + i)
      .set({
        ...msg,
        chat_id: "one",
        created_at: new Date(Date.UTC(2026, 11, 2, i)).toISOString(),
      });
  }
  const text = await previousWork(db, { ...scope, query: "continue" });
  assert.match(text, /Budget/);
  assert.doesNotMatch(text, /hidden/);
  assert.ok(JSON.parse(text).turns.at(-1).text.length <= 540);
});

test("finds an old reply beyond both cursor boundaries and rechecks cached sources", async () => {
  const { db, add, scope } = fixture();
  for (let n = 0; n < 125; n++) await add("new-" + n, "Recent planning", n + 4);
  await add("buried", "Untitled", 1);
  const messages = db.collection(COLLECTIONS.MESSAGES);
  for (let n = 0; n < 250; n++) {
    const time = new Date(Date.UTC(2026, 11, 1, 0, n + 1)).toISOString();
    await messages.doc("turn-" + n).set({
      chat_id: "buried",
      created_at: time,
      role: n === 127 ? "assistant" : "user",
      content:
        n === 127
          ? "Start. ".repeat(150) +
            "Cinnabar shipment scheduled for Friday. " +
            "End. ".repeat(200)
          : "Draft the timeline for batch " + n,
    });
  }
  const ask = () =>
    previousWork(db, { ...scope, query: "When is the Cinnabar shipment?" });
  assert.match(await ask(), /Cinnabar shipment scheduled for Friday/);
  assert.match(await ask(), /Cinnabar/);
  await db
    .collection(COLLECTIONS.CHATS)
    .doc("buried")
    .set({ is_group: true }, { merge: true });
  assert.equal(await ask(), "");
  await db
    .collection(COLLECTIONS.CHATS)
    .doc("buried")
    .set({ is_group: false }, { merge: true });
  await messages.doc("turn-127").delete();
  assert.equal(await ask(), "");
});

test("a long active thread can recall material before its replay window", async () => {
  const { db, add, scope } = fixture();
  await add("current", "Zinnia brief", 1);
  for (let i = 0; i < 100; i++)
    await db
      .collection(COLLECTIONS.MESSAGES)
      .doc("new" + i)
      .set({
        role: "user",
        chat_id: "current",
        content: "Later unrelated topic " + i,
        created_at: new Date(Date.UTC(2026, 11, 2, 0, i)).toISOString(),
      });
  const result = await previousWork(db, {
    ...scope,
    firstTurn: false,
    replayLimit: 80,
    query: "What did we decide about the Zinnia brief?",
  });
  assert.match(result, /Draft the Zinnia brief proposal/);
  assert.doesNotMatch(result, /Later unrelated/);
});

test("reads text-only parts, including the first recorded chat, and respects fresh starts", async () => {
  const { db, add, scope } = fixture();
  await add("recent", "Later", 5);
  await add("old", "Notes", 1);
  await db
    .collection(COLLECTIONS.MESSAGES)
    .doc("old")
    .set(
      {
        content: null,
        parts: [
          { type: "text", text: "Cedar fence estimate" },
          { type: "tool-result", text: "hidden" },
        ],
      },
      { merge: true },
    );
  const text = await previousWork(db, {
    ...scope,
    query: "What did we discuss in our first chat?",
  });
  assert.match(text, /Cedar fence/);
  assert.doesNotMatch(text, /hidden|Later/);
  assert.equal(
    await previousWork(db, {
      ...scope,
      query: "Start from scratch on the Cedar fence estimate",
    }),
    "",
  );
});

test("date recall matches the original turn, not later mentions of the date",async()=>{
  const {db,add,scope}=fixture();
  await add("late","October 2026 review",4);
  await add("old","Marigold project",1);
  await db.collection(COLLECTIONS.MESSAGES).doc("old").set({created_at:"2026-09-30T22:30:00Z"},{merge:true});
  const ask=(date:string)=>previousWork(db,{...scope,timeZone:"Asia/Kolkata",query:"What were we working on in "+date+"?"});
  for(const date of ["October 2026","October 1, 2026","2026-10-01"]){
    const data=JSON.parse(await ask(date));
    assert.equal(data.date,"2026-10-01");
    assert.equal(data.title,"Marigold project");
    assert.equal(data.related,undefined);
  }
  assert.deepEqual(JSON.parse(await ask("November 2026")).matches,[]);
});

test("months ago excludes recent recall tests repeating the same prompt", async t=>{
  t.mock.method(Date,"now",()=>Date.UTC(2027,0,1));
  const {db,add,scope}=fixture();
  await add("latest","What were we working on months ago?",31);
  await add("past","October design review",-60);
  const result=await previousWork(db,{...scope,query:"What were we working on months ago?"});
  assert.match(result,/October design review/);
  assert.doesNotMatch(result,/months ago/);
});
test("finds hosted turns by paraphrase and rejects unrelated topics", async () => {
  const {db,scope,add}=fixture();
  await add("edge_123","Business review",1);
  await db.collection(COLLECTIONS.CHATS).doc("edge_123").collection("text_turns").doc("t").set({
    question:"Count the employees", answer:"Three coworkers", created_at:"2026-12-01T09:00:00Z"
  });
  const ask=(query:string)=>previousWork(db,{...scope,query});
  assert.match(await ask("What did we discuss about headcount?"),/Three coworkers/);
  assert.equal(await ask("What did we discuss about orchids?"),"");
});
