import assert from "node:assert/strict";
import test from "node:test";

import { COLLECTIONS, type WorkActionRequest, type WorkChannelConnection, type WorkMissionRiskClass } from "@/lib/firebase/schema";
import { generateEncryptionKey } from "@/lib/utils/encryption";
import {
  approvalCode,
  deterministicClientId,
  formatApprovalPrompt,
  handleOwnerChannelText,
  isApprovableFromChat,
  parseOwnerCommand,
  type ChannelBridgeDeps,
} from "./agent-channel-bridge";
import { createChannelLinkCode } from "./agent-channel-link";
import { notifyLinkedChannels } from "./agent-channel-notify";
import { announceLinkedChannels, consumeLinkCodes, processLinkedChannelMessages } from "./agent-channel-service";
import { InMemoryFirestore } from "./in-memory-firestore";

process.env.INTEGRATION_ENCRYPTION_KEY = process.env.INTEGRATION_ENCRYPTION_KEY || generateEncryptionKey();

function request(id: string, risk: WorkMissionRiskClass = "write", overrides: Partial<WorkActionRequest> = {}): WorkActionRequest {
  return {
    id,
    user_id: "alice",
    tenant_id: "alice",
    mission_id: `mission_${id}`,
    cycle_id: `cycle_${id}`,
    action_id: "a1",
    contract_version: 1,
    capability_id: "gmail",
    tool_name: "sendGmailMessage",
    mcp_server_id: null,
    operation_name: null,
    risk,
    destination: "sam@acme.com",
    model_cost_cents: 0,
    external_spend_cents: 0,
    action_payload: { arguments: { subject: "Quote for Acme", body: "Hi Sam, attached is the quote." } },
    action_digest: "d".repeat(64),
    status: "pending",
    reason: "Outbound messages need your approval.",
    expires_at: "2099-01-01T00:00:00.000Z",
    created_at: "2026-10-02T10:00:00.000Z",
    updated_at: "2026-10-02T10:00:00.000Z",
    approved_at: null,
    approved_by_user_id: null,
    rejected_at: null,
    rejected_by_user_id: null,
    consumed_at: null,
    consumed_by_worker_id: null,
    ...overrides,
  };
}

function deps(pending: WorkActionRequest[], extras: Partial<ChannelBridgeDeps> = {}) {
  const calls = { review: [] as Array<{ requestId: string; action: string }>, converse: [] as string[] };
  const bridge: ChannelBridgeDeps = {
    listPending: async () => pending,
    missionTitle: async () => "Follow up with Acme",
    review: async (_user, input) => {
      calls.review.push({ requestId: input.requestId, action: input.action });
      return { ok: true };
    },
    converse: async (_user, input) => {
      calls.converse.push(input.text);
      return "Here is my answer.";
    },
    ...extras,
  };
  return { bridge, calls };
}

test("approve and reject replies are read strictly, and casual words never carry a code", () => {
  const code = (text: string) => parseOwnerCommand(text);
  assert.deepEqual(code("approve k7q2"), { kind: "approve", code: "K7Q2", explicit: true });
  assert.deepEqual(code("Reject K7Q2."), { kind: "reject", code: "K7Q2", explicit: true });
  assert.deepEqual(code("yes"), { kind: "approve", code: null, explicit: false });
  assert.deepEqual(code("👍🏽"), { kind: "approve", code: null, explicit: false });
  assert.deepEqual(code("no!"), { kind: "reject", code: null, explicit: false });
  assert.deepEqual(code("❌"), { kind: "reject", code: null, explicit: false });
  assert.deepEqual(code("approve"), { kind: "approve", code: null, explicit: false });
  for (const message of [
    "yes sure",
    "yes please send it",
    "no thanks, maybe later",
    "can you approve the invoice for me?",
    "what is waiting?",
    "",
    "   ",
    "a".repeat(200),
  ]) {
    assert.deepEqual(code(message), { kind: "message" }, message.slice(0, 30));
  }
});

test("a code is short, stable, unambiguous and differs between actions", () => {
  assert.equal(approvalCode("req_1"), approvalCode("req_1"));
  assert.match(approvalCode("req_1"), /^[A-HJ-NP-Z2-9]{4}$/);
  const codes = new Set(Array.from({ length: 200 }, (_, index) => approvalCode(`request_${index}`)));
  assert.ok(codes.size > 190, "few collisions in a realistic pending list");
  assert.match(deterministicClientId("telegram:1:2"), /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.equal(deterministicClientId("x"), deterministicClientId("x"));
  assert.notEqual(deterministicClientId("x"), deterministicClientId("y"));
});

test("the approval prompt quotes the action, names the code, and hides secrets", () => {
  const prompt = formatApprovalPrompt(
    request("req_1", "write", { action_payload: { arguments: { subject: "Key", body: "use https://u:p4ss@host.example/x" } } }),
    "Follow up with Acme"
  );
  assert.match(prompt, /Follow up with Acme/);
  assert.match(prompt, /send gmail message/);
  assert.match(prompt, /sam@acme\.com/);
  assert.ok(prompt.includes(`approve ${approvalCode("req_1")}`));
  assert.ok(!prompt.includes("p4ss"), "credentials in a link are redacted");

  const money = formatApprovalPrompt(request("req_2", "financial"), null);
  assert.ok(money.includes("only be approved in the Rearvy app"));
  assert.ok(!money.includes(`"approve ${approvalCode("req_2")}"`), "no chat approval is offered for money");
  assert.ok(money.includes(`reject ${approvalCode("req_2")}`), "a rejection always can be");
  assert.deepEqual(
    (["read", "draft", "write", "publish", "financial", "destructive", "credential", "admin"] as const).filter(isApprovableFromChat),
    ["read", "draft", "write", "publish"]
  );
});

test("a lone waiting action is approved by a plain yes, and exactly that action", async () => {
  const { bridge, calls } = deps([request("req_1")]);
  const reply = await handleOwnerChannelText(bridge, "alice", { id: "m1", text: "yes" });
  assert.deepEqual(calls.review, [{ requestId: "req_1", action: "approve" }]);
  assert.match(reply, /Approved/);
  assert.equal(calls.converse.length, 0, "a decision is not also sent to the model");
});

test("with several waiting, a bare yes is refused and a code picks one", async () => {
  const { bridge, calls } = deps([request("req_1"), request("req_2")]);
  const ambiguous = await handleOwnerChannelText(bridge, "alice", { id: "m1", text: "👍" });
  assert.equal(calls.review.length, 0, "nothing is approved on a guess");
  assert.ok(ambiguous.includes(approvalCode("req_1")) && ambiguous.includes(approvalCode("req_2")));

  await handleOwnerChannelText(bridge, "alice", { id: "m2", text: `reject ${approvalCode("req_2").toLowerCase()}` });
  assert.deepEqual(calls.review, [{ requestId: "req_2", action: "reject" }]);

  const unknown = await handleOwnerChannelText(bridge, "alice", { id: "m3", text: "approve ZZZZ" });
  assert.match(unknown, /could not find/i);
  assert.equal(calls.review.length, 1);
});

test("money, deletion, credentials and admin are never approved from a chat, but can be rejected", async () => {
  for (const risk of ["financial", "destructive", "credential", "admin"] as const) {
    const { bridge, calls } = deps([request("req_1", risk)]);
    const refused = await handleOwnerChannelText(bridge, "alice", { id: "m1", text: `approve ${approvalCode("req_1")}` });
    assert.match(refused, /only be approved in the Rearvy app/, risk);
    assert.equal(calls.review.length, 0, risk);
    await handleOwnerChannelText(bridge, "alice", { id: "m2", text: "no" });
    assert.deepEqual(calls.review, [{ requestId: "req_1", action: "reject" }], risk);
  }
});

test("yes with nothing waiting is just conversation, but a named code with nothing waiting is an answer", async () => {
  const { bridge, calls } = deps([]);
  assert.equal(await handleOwnerChannelText(bridge, "alice", { id: "m1", text: "yes" }), "Here is my answer.");
  assert.deepEqual(calls.converse, ["yes"]);
  assert.match(await handleOwnerChannelText(bridge, "alice", { id: "m2", text: "approve AB23" }), /Nothing is waiting/);
  assert.equal(calls.converse.length, 1);
});

test("a stale approval is explained, and a failed model reply gets a plain apology", async () => {
  const stale = deps([request("req_1")], { review: async () => ({ ok: false, reason: "The action approval is stale." }) });
  assert.match(await handleOwnerChannelText(stale.bridge, "alice", { id: "m1", text: "yes" }), /no longer valid: The action approval is stale/);
  const gone = deps([request("req_1")], { review: async () => null });
  assert.match(await handleOwnerChannelText(gone.bridge, "alice", { id: "m1", text: "yes" }), /could not find that approval/);
  const silent = deps([], { converse: async () => null });
  assert.match(await handleOwnerChannelText(silent.bridge, "alice", { id: "m1", text: "hello" }), /try again/i);
});

// ---- the whole path, against a fake Telegram -----------------------------------------------

type Sent = { url: string; body: Record<string, unknown> };

async function withTelegram<T>(run: (sent: Sent[]) => Promise<T>) {
  const sent: Sent[] = [];
  const realFetch = globalThis.fetch;
  process.env.TELEGRAM_BOT_TOKEN = "test-token";
  globalThis.fetch = (async (input: unknown, init?: { body?: string }) => {
    sent.push({ url: String(input), body: JSON.parse(init?.body ?? "{}") });
    return new Response(JSON.stringify({ ok: true, result: { message_id: sent.length } }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  try {
    return await run(sent);
  } finally {
    globalThis.fetch = realFetch;
  }
}

async function connect(db: ReturnType<InMemoryFirestore["asFirestore"]>) {
  const connection: Partial<WorkChannelConnection> = {
    user_id: "alice",
    provider: "telegram",
    label: "My Telegram",
    status: "active",
    agent_id: null,
    team_id: null,
    external_channel_id: null,
    created_at: "2026-10-02T10:00:00.000Z",
    updated_at: "2026-10-02T10:00:00.000Z",
  };
  await db.collection(COLLECTIONS.WORK_CHANNEL_CONNECTIONS).doc("conn_1").set(connection);
  return "conn_1";
}

const inbound = (text: string, overrides: Record<string, string | null> = {}) => ({
  externalMessageId: overrides.id ?? "100",
  externalChannelId: overrides.channel ?? "555",
  senderId: overrides.sender ?? "777",
  text,
  payload: {},
});

test("linking, chatting and approving work end to end, and strangers get nothing", async () => {
  await withTelegram(async (sent) => {
    const db = new InMemoryFirestore().asFirestore();
    const connectionId = await connect(db);
    const { code } = await createChannelLinkCode(db, "alice", connectionId);

    // A stranger posting a made-up code links nothing and gets no reply.
    const forged = await consumeLinkCodes(db, "telegram", [inbound("RV-AAAAAAAA", { sender: "999", id: "1" })]);
    assert.equal(forged.linked.length, 0);
    assert.equal(forged.remaining.length, 1);

    // The owner posts the real code from their account.
    const linking = await consumeLinkCodes(db, "telegram", [inbound(`here ${code}`, { id: "2" })]);
    assert.deepEqual(linking.linked, [{ userId: "alice", connectionId }]);
    assert.equal(linking.remaining.length, 0, "the code message is consumed, not stored or answered");
    await announceLinkedChannels(db, linking.linked);
    assert.equal(sent.length, 1);
    assert.match(sent[0].url, /api\.telegram\.org\/bottest-token\/sendMessage/);
    assert.equal(sent[0].body.chat_id, "555");
    assert.match(String(sent[0].body.text), /You are linked/);

    // The code cannot be used again, even by the same sender.
    const replay = await consumeLinkCodes(db, "telegram", [inbound(code, { id: "3" })]);
    assert.equal(replay.linked.length, 0);

    // The owner chats and approves.
    const { bridge, calls } = deps([request("req_1")]);
    await processLinkedChannelMessages(db, "telegram", [inbound("what is the status?", { id: "10" })], {
      ...bridge,
      listPending: async () => [],
    });
    assert.equal(sent.length, 2);
    assert.equal(sent[1].body.text, "Here is my answer.");

    await processLinkedChannelMessages(db, "telegram", [inbound(`approve ${approvalCode("req_1")}`, { id: "11" })], bridge);
    assert.deepEqual(calls.review, [{ requestId: "req_1", action: "approve" }]);
    assert.equal(sent.length, 3);

    // A redelivered webhook is not answered twice.
    await processLinkedChannelMessages(db, "telegram", [inbound(`approve ${approvalCode("req_1")}`, { id: "11" })], bridge);
    assert.equal(sent.length, 3);
    assert.equal(calls.review.length, 1);

    const simultaneous = inbound("give me a quick update", { id: "14" });
    await Promise.all([
      processLinkedChannelMessages(db, "telegram", [simultaneous], bridge),
      processLinkedChannelMessages(db, "telegram", [simultaneous], bridge),
    ]);
    assert.equal(sent.length, 4, "concurrent deliveries of one provider message produce one reply");
    assert.equal(calls.converse.length, 2, "the owner receives one reply for each unique message");

    // Someone else in the same chat, and the owner from another chat, are ignored.
    await processLinkedChannelMessages(db, "telegram", [inbound("approve everything", { sender: "888", id: "12" })], bridge);
    await processLinkedChannelMessages(db, "telegram", [inbound("hello", { channel: "999", id: "13" })], bridge);
    assert.equal(sent.length, 4);
    assert.equal(calls.review.length, 1);
    assert.equal(calls.converse.length, 2, "only the owner's own chat ever reached the model");
  });
});

test("channel notices are sent once per connection, and only for things worth a buzz", async () => {
  const db = new InMemoryFirestore().asFirestore();
  const connectionId = await connect(db);
  await db.collection(COLLECTIONS.WORK_CHANNEL_CONNECTIONS).doc(connectionId).set(
    { agent_link: { sender_id: "777", channel_id: "555", linked_at: "2026-10-02T10:00:00.000Z" } },
    { merge: true }
  );
  const pending = request("req_1");
  await db.collection(COLLECTIONS.WORK_ACTION_REQUESTS).doc("req_1").set(
    (({ id: _id, ...rest }) => rest)(pending)
  );

  const sentTexts: string[] = [];
  const send = async (_db: unknown, connection: WorkChannelConnection, text: string) => {
    assert.equal(connection.agent_link?.channel_id, "555");
    sentTexts.push(text);
    return { ok: true };
  };
  const mission = { id: "mission_req_1", user_id: "alice", tenant_id: "alice", title: "Follow up with Acme", status: "awaiting_action_approval" } as never;
  const approvalCycle = { id: "cycle_1", user_id: "alice", mission_id: "mission_req_1", status: "awaiting_action_approval", approval_request_id: "req_1" } as never;

  await notifyLinkedChannels(db, mission, approvalCycle, send);
  await notifyLinkedChannels(db, mission, approvalCycle, send);
  assert.equal(sentTexts.length, 1, "a repeat report does not repeat the message");
  assert.ok(sentTexts[0].includes(`approve ${approvalCode("req_1")}`));

  // An ordinary finished cycle of a task that is still going stays in the app.
  const runningMission = { ...(mission as object), status: "running" } as never;
  await notifyLinkedChannels(db, runningMission, { id: "cycle_2", user_id: "alice", mission_id: "mission_req_1", status: "completed", summary: "Did a thing" } as never, send);
  assert.equal(sentTexts.length, 1);

  // A task that is done for good is worth a message.
  const doneMission = { ...(mission as object), status: "completed" } as never;
  await notifyLinkedChannels(db, doneMission, { id: "cycle_3", user_id: "alice", mission_id: "mission_req_1", status: "completed", summary: "Report ready." } as never, send);
  assert.equal(sentTexts.length, 2);
  assert.match(sentTexts[1], /Finished: Follow up with Acme/);

  // Another owner's cycle never reaches this channel.
  await notifyLinkedChannels(db, { ...(mission as object), user_id: "bob" } as never, approvalCycle, send);
  assert.equal(sentTexts.length, 2);
});
