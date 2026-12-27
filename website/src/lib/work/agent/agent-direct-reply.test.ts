import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryFirestore } from "./in-memory-firestore";
import { createCoworker } from "../coworkers/coworker-store";
import { instructCoworker } from "../coworkers/coworker-instruct";
import { NO_TOOLS_NOTICE, buildDirectMessages, directSystemPrompt, selectDirectToolNames, withNoToolsNotice } from "./agent-direct-reply.ts";
import type { AgentStoredMessage } from "./agent-conversation";

const message = (id: string, role: "user" | "agent", text: string, at: string, coworker_id: string | null = "w1"): AgentStoredMessage => ({
  id, user_id: "owner", tenant_id: "owner", role, client_id: null, text, mission_id: null, contract_version: null, reply_to: null, coworker_id, attachments: [], created_at: at,
});

const ALL = [
  "searchWeb", "lookupDomain", "getOperatingProfile", "generateDocument", "prepareGmailMessage",
  "mcp_composio_composio_search_tools", "computerRun", "computerReadFile",
  "runBrowserTask", "controlBrowserSession", "createCalendarEvent", "createNotionPage", "createGoogleDriveFile", "saveMemory",
  "sendGmailMessage", "sendSlackMessage", "runTerminalCommand", "writeFile", "readFile", "askUser", "saveChatAsAgent",
  "updateProfile", "executeWorkflow", "handOffToSlave", "ext_stripe_refund", "totallyUnknownTool",
];

test("Ask first offers reads, drafts and the isolated computer, not the browser or writes", () => {
  const offered = selectDirectToolNames(ALL, "ask");
  for (const safe of ["searchWeb", "lookupDomain", "getOperatingProfile", "generateDocument", "prepareGmailMessage", "mcp_composio_composio_search_tools", "computerRun", "computerReadFile"]) {
    assert.ok(offered.includes(safe), safe);
  }
  for (const blocked of ["runBrowserTask", "createCalendarEvent", "createNotionPage", "saveMemory", "sendGmailMessage", "runTerminalCommand", "askUser"]) {
    assert.ok(!offered.includes(blocked), `${blocked} needs Full access or approval`);
  }
});

test("Full access adds the browser and routine writes, never sending, spending or admin", () => {
  const offered = selectDirectToolNames(ALL, "full");
  for (const routine of ["runBrowserTask", "controlBrowserSession", "createCalendarEvent", "createNotionPage", "createGoogleDriveFile", "saveMemory", "searchWeb", "computerRun"]) {
    assert.ok(offered.includes(routine), routine);
  }
  for (const critical of ["sendGmailMessage", "sendSlackMessage", "runTerminalCommand", "writeFile", "readFile", "askUser", "saveChatAsAgent", "updateProfile", "executeWorkflow", "handOffToSlave", "ext_stripe_refund", "totallyUnknownTool"]) {
    assert.ok(!offered.includes(critical), `${critical} must never be offered in a plain reply`);
  }
});

test("the default access level is the careful one", () => {
  assert.deepEqual(selectDirectToolNames(ALL), selectDirectToolNames(ALL, "ask"));
});

test("the prompt tells the worker what it may do at each level and to answer now", () => {
  const worker = { name: "Aro", title: "Researcher", role: "Cite every source." };
  const ask = directSystemPrompt(worker, "Standing rules:\n- Keep it short");
  assert.match(ask, /You are Aro/);
  assert.match(ask, /never say you will keep working/i);
  assert.match(ask, /turn on "Full access"/);
  assert.match(ask, /<owner_profile>[\s\S]*Keep it short[\s\S]*<\/owner_profile>/);
  assert.ok(!/owner_profile/.test(directSystemPrompt(worker, "  ")));
  const full = directSystemPrompt(worker, "", "full");
  assert.match(full, /Full access for this chat/);
  assert.match(full, /watch it live on the right/);
  assert.match(full, /cannot send messages or posts, spend money, delete data/);
});

test("the model sees this worker's recent conversation, opening on a user turn and ending on the new message", () => {
  const coworker = { id: "w1", is_default: false };
  const thread = [
    message("a0", "agent", "stray opener", "2026-10-02T09:00:00Z"),
    message("u1", "user", "find investors", "2026-10-02T09:01:00Z"),
    message("a1", "agent", "Here are three.", "2026-10-02T09:02:00Z"),
    message("x1", "user", "someone else's chat", "2026-10-02T09:03:00Z", "w2"),
    message("u2", "user", "narrow to AI", "2026-10-02T09:04:00Z"),
  ];
  const built = buildDirectMessages({ id: "u2", text: "narrow to AI" }, thread, coworker);
  assert.deepEqual(built.map(m => [m.role, m.content]), [
    ["user", "find investors"],
    ["assistant", "Here are three."],
    ["user", "narrow to AI"],
  ]);
});

test("the default worker also owns messages from before the roster existed", () => {
  const built = buildDirectMessages(
    { id: "u2", text: "and now?" },
    [message("u1", "user", "hello", "2026-10-02T09:01:00Z", null), message("a1", "agent", "hi", "2026-10-02T09:02:00Z", null)],
    { id: "default", is_default: true }
  );
  assert.equal(built.length, 3);
  assert.equal(built.at(-1)?.content, "and now?");
  assert.equal(buildDirectMessages({ id: "n", text: "x" }, [message("u1", "user", "old", "2026-10-02T09:01:00Z", null)], { id: "w1", is_default: false }).length, 1);
});

test("answer-directly mode never turns a job-shaped message into a task", async () => {
  const db = new InMemoryFirestore().asFirestore();
  const worker = await createCoworker(db, "owner", { name: "Aro", role: "Research." });
  for (const text of ["i want you to find me investors for rearvy", "do my promo", "write a weekly newsletter about our launch"]) {
    assert.deepEqual(await instructCoworker(db, "owner", worker.id, { text, mode: "chat" }), { action: "answer" }, text);
  }
});

test("a worker knows it is a Rearvy worker, not ChatGPT, and may ask and follow up", () => {
  const prompt = directSystemPrompt({ name: "Scout", title: "Researcher", role: "" }, "");
  assert.match(prompt, /Scout is a worker inside Rearvy/);
  assert.match(prompt, /not ChatGPT/);
  assert.match(prompt, /never say you were built by OpenAI/i);
  assert.match(prompt, /ask the owner one short question at a time/);
  assert.match(prompt, /push back on a shaky assumption/);
  assert.match(prompt, /Rearvy chat is the owner's general assistant/);
});

test("a reply sent without tools says so, after the prompt that talks about tools and a browser", () => {
  const worker = { name: "Aro", title: "Researcher", role: "Cite every source." };
  const full = directSystemPrompt(worker, "", "full");
  const toolless = withNoToolsNotice(full);
  assert.ok(toolless.startsWith(full), "the notice comes last so it wins over the earlier tool wording");
  assert.match(toolless, /no tools or functions in this reply/);
  assert.match(toolless, /Never call a tool/);
  assert.equal(toolless.endsWith(NO_TOOLS_NOTICE), true);
});
