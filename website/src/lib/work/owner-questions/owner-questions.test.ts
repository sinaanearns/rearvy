import assert from "node:assert/strict";
import test from "node:test";

import type { ToolContext } from "@/lib/ai/types";
import { askOwner, checkSavedLogins, findLoginInMemories, prepareNewLogin, recordReplyFeedback } from "@/lib/ai/tools/owner-contact";
import { generateEncryptionKey } from "@/lib/utils/encryption";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { InMemoryFirestore } from "../agent/in-memory-firestore";
import { INSIGHT_THRESHOLD, listFeedback, recordFeedback, summarizeFeedback } from "../feedback/feedback-store";
import { findLoginHandle, readLoginSecret, saveLogin } from "../logins/login-vault";
import { resolveMissionCapabilityAccess } from "../mission-capabilities";
import { BUILT_IN_ABILITY_IDS, OWNER_CONTACT_TOOL_NAMES } from "../abilities";
import { getNativeMissionToolRisk } from "../mission-policy";
import { answerMessage } from "./owner-question-service";
import {
  answerOwnerQuestion,
  askOwnerQuestion,
  hasLoginSearchConsent,
  LOGIN_OPTION_ADDED,
  LOGIN_OPTION_CHECK,
  LOGIN_OPTION_OTHER_WAY,
  LOGIN_OPTION_SIGN_UP,
  listOwnerQuestions,
  OwnerQuestionError,
} from "./owner-question-store";
import { loadOwnerContext } from "./owner-context";
import type { WorkMission } from "@/lib/firebase/schema";

process.env.INTEGRATION_ENCRYPTION_KEY = process.env.INTEGRATION_ENCRYPTION_KEY || generateEncryptionKey();

const MISSION = { id: "mission_1", user_id: "alice", coworker_id: "cw_1" };

function context(db: InMemoryFirestore, overrides: Partial<ToolContext> = {}): ToolContext {
  return { userId: "alice", adminDb: db.asFirestore(), coworkerId: "cw_1", missionId: "mission_1", ...overrides };
}

async function run<T>(built: { execute?: (input: never, options: never) => unknown }, input: unknown): Promise<T> {
  return (await built.execute!(input as never, { toolCallId: "t", messages: [] } as never)) as T;
}

test("a login question offers the three ways out, sign up first, and asks once", async () => {
  const db = new InMemoryFirestore();
  const first = await askOwnerQuestion(db.asFirestore(), MISSION, { kind: "login", site: "https://www.linkedin.com/" });
  assert.equal(first.created, true);
  assert.equal(first.question.site, "linkedin.com");
  assert.deepEqual(first.question.options.map((o) => o.id), [LOGIN_OPTION_SIGN_UP, LOGIN_OPTION_CHECK, LOGIN_OPTION_OTHER_WAY]);
  assert.equal(first.question.options[0].recommended, true, "signing up is the recommended way");

  const again = await askOwnerQuestion(db.asFirestore(), MISSION, { kind: "login", site: "linkedin.com" });
  assert.equal(again.created, false, "asking again does not nag");
  assert.equal(again.question.id, first.question.id);
  assert.equal((await listOwnerQuestions(db.asFirestore(), "alice", { status: "open" })).length, 1);
});

test("answering records the choice once, and only a real choice", async () => {
  const db = new InMemoryFirestore().asFirestore();
  const { question } = await askOwnerQuestion(db, MISSION, { kind: "login", site: "linkedin.com" });

  await assert.rejects(() => answerOwnerQuestion(db, "alice", question.id, { optionId: "nonsense" }), OwnerQuestionError);
  await assert.rejects(() => answerOwnerQuestion(db, "bob", question.id, { optionId: LOGIN_OPTION_CHECK }), /not found/i, "not another owner's");

  const answered = await answerOwnerQuestion(db, "alice", question.id, { optionId: LOGIN_OPTION_CHECK });
  assert.equal(answered.status, "answered");
  assert.equal(answered.answer_id, LOGIN_OPTION_CHECK);
  await assert.rejects(() => answerOwnerQuestion(db, "alice", question.id, { optionId: LOGIN_OPTION_SIGN_UP }), /already been answered/);
  assert.match(answerMessage(answered), /findLoginInMemories/);
  assert.equal((await listOwnerQuestions(db, "alice", { status: "open" })).length, 0, "it is no longer open");
});

test("a question can be dismissed and the worker is told not to ask again", async () => {
  const db = new InMemoryFirestore().asFirestore();
  const { question } = await askOwnerQuestion(db, MISSION, { kind: "login", site: "linkedin.com" });
  const dismissed = await answerOwnerQuestion(db, "alice", question.id, { dismiss: true });
  assert.equal(dismissed.status, "dismissed");
  assert.match(answerMessage(dismissed), /Do not ask/);
  assert.equal((await askOwnerQuestion(db, MISSION, { kind: "login", site: "linkedin.com" })).created, false);
});

test("a worker cannot bury its owner in questions", async () => {
  const db = new InMemoryFirestore().asFirestore();
  for (let index = 0; index < 5; index += 1) {
    await askOwnerQuestion(db, MISSION, { kind: "login", site: `site${index}.com` });
  }
  await assert.rejects(() => askOwnerQuestion(db, MISSION, { kind: "login", site: "one-more.com" }), /several unanswered/);
});

test("searching for a login needs the owner to have said yes for that site and that task", async () => {
  const db = new InMemoryFirestore().asFirestore();
  const { question } = await askOwnerQuestion(db, MISSION, { kind: "login", site: "linkedin.com" });
  assert.equal(await hasLoginSearchConsent(db, MISSION, "linkedin.com"), false, "not asked yet");
  await answerOwnerQuestion(db, "alice", question.id, { optionId: LOGIN_OPTION_CHECK });
  assert.equal(await hasLoginSearchConsent(db, MISSION, "linkedin.com"), true);
  assert.equal(await hasLoginSearchConsent(db, MISSION, "facebook.com"), false, "a different site is a different question");
  assert.equal(await hasLoginSearchConsent(db, { id: "mission_2", user_id: "alice" }, "linkedin.com"), false, "a different task is too");
});

test("choosing another way, or signing up, does not allow a search", async () => {
  const db = new InMemoryFirestore().asFirestore();
  const { question } = await askOwnerQuestion(db, MISSION, { kind: "login", site: "linkedin.com" });
  await answerOwnerQuestion(db, "alice", question.id, { optionId: LOGIN_OPTION_OTHER_WAY });
  assert.equal(await hasLoginSearchConsent(db, MISSION, "linkedin.com"), false);
});

test("typing in your own login answers the question", async () => {
  const db = new InMemoryFirestore().asFirestore();
  const { question } = await askOwnerQuestion(db, MISSION, { kind: "login", site: "linkedin.com" });
  const answered = await answerOwnerQuestion(db, "alice", question.id, { optionId: LOGIN_OPTION_ADDED });
  assert.equal(answered.status, "answered");
  assert.match(answerMessage(answered), /Sign in with it/);
});

test("an insight asks whether to update the work, with yes recommended", async () => {
  const db = new InMemoryFirestore().asFirestore();
  const { question } = await askOwnerQuestion(db, MISSION, {
    kind: "insight",
    title: "Investors like the product but say you have no users yet",
    body: "5 of 7 replies said the same.",
  });
  assert.deepEqual(question.options.map((o) => o.label), ["Yes, update the work", "No, keep going as is"]);
  assert.equal(question.options[0].recommended, true);
});

test("replies that agree add up, and the worker is told when it is time to report", async () => {
  const db = new InMemoryFirestore().asFirestore();
  const lessons = ["no users yet", "No users yet!", "has no users yet", "pricing unclear"];
  let last = null as Awaited<ReturnType<typeof recordFeedback>> | null;
  for (const lesson of lessons) {
    last = await recordFeedback(db, MISSION, { about: "investor", sentiment: "negative", quote: `They said: ${lesson}`, lesson });
  }
  const summary = summarizeFeedback(await listFeedback(db, MISSION));
  assert.equal(summary[0].count, 3, "the three wordings of one point count together");
  assert.ok(summary[0].count >= INSIGHT_THRESHOLD);
  assert.equal(summary[1].count, 1);
  assert.equal(last?.insight, null, "the last reply was about something else");
  const third = await recordFeedback(db, MISSION, { about: "investor", sentiment: "negative", quote: "no users", lesson: "no users yet" });
  assert.equal(third.insight?.count, 4);
  assert.deepEqual(await listFeedback(db, { id: "mission_2", user_id: "alice" }), [], "another task's replies are separate");
  assert.deepEqual(await listFeedback(db, { id: "mission_1", user_id: "bob" }), [], "another owner's too");
});

test("what the planner reads names logins but never carries a password", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  await saveLogin(db, "alice", { site: "linkedin.com", username: "a@x.com", password: "Sup3rSecretPw" });
  const { question } = await askOwnerQuestion(db, MISSION, { kind: "login", site: "facebook.com" });
  await recordFeedback(db, MISSION, { about: "x", sentiment: "negative", quote: "no users", lesson: "no users yet" });
  const text = await loadOwnerContext(db, MISSION as unknown as WorkMission);
  assert.ok(text);
  assert.match(text, /linkedin\.com \(a@x\.com\)/);
  assert.match(text, /WAITING for the owner/);
  assert.match(text, /no users yet/);
  assert.ok(!text.includes("Sup3rSecretPw"));
  await answerOwnerQuestion(db, "alice", question.id, { optionId: LOGIN_OPTION_CHECK });
  assert.match((await loadOwnerContext(db, MISSION as unknown as WorkMission)) ?? "", /You may now call findLoginInMemories for facebook\.com/);
});

test("the tools: asking never pauses, checking never returns a password", async () => {
  const fake = new InMemoryFirestore();
  const ctx = context(fake);
  const asked = await run<{ asked: boolean; message: string }>(askOwner(ctx) as never, { topic: "login", site: "linkedin.com" });
  assert.equal(asked.asked, true);
  assert.match(asked.message, /Carry on/);

  await saveLogin(ctx.adminDb, "alice", { site: "linkedin.com", username: "a@x.com", password: "Sup3rSecretPw" });
  const checked = await run<{ logins: Array<Record<string, unknown>> }>(checkSavedLogins(ctx) as never, {});
  assert.deepEqual(checked.logins, [{ site: "linkedin.com", username: "a@x.com" }]);
  assert.ok(!JSON.stringify(checked).includes("Sup3rSecretPw"));
});

test("the tools work only inside a task", async () => {
  const ctx = context(new InMemoryFirestore(), { missionId: null });
  await assert.rejects(() => run(askOwner(ctx) as never, { topic: "login", site: "linkedin.com" }), /inside a task/);
});

test("findLoginInMemories refuses without consent, then saves what it finds without returning it", async () => {
  const fake = new InMemoryFirestore();
  const ctx = context(fake);
  await fake.collection(COLLECTIONS.WORK_AGENT_MESSAGES).doc("m1").set({
    user_id: "alice", role: "user", text: "my linkedin login: me@work.com password: Tr0ub4dor3", created_at: "2026-10-01T00:00:00.000Z",
  });

  const refused = await run<{ refused?: boolean; found: boolean }>(findLoginInMemories(ctx) as never, { site: "linkedin.com" });
  assert.equal(refused.refused, true);
  assert.equal(await findLoginHandle(ctx.adminDb, "alice", "linkedin.com"), null, "nothing was saved");

  const { question } = await askOwnerQuestion(ctx.adminDb, MISSION, { kind: "login", site: "linkedin.com" });
  await answerOwnerQuestion(ctx.adminDb, "alice", question.id, { optionId: LOGIN_OPTION_CHECK });
  const found = await run<{ found: boolean; username: string }>(findLoginInMemories(ctx) as never, { site: "linkedin.com" });
  assert.equal(found.found, true);
  assert.equal(found.username, "me@work.com");
  assert.ok(!JSON.stringify(found).includes("Tr0ub4dor3"), "the password is not returned");
  const secret = await readLoginSecret(ctx.adminDb, "alice", "linkedin.com");
  assert.equal(secret?.password, "Tr0ub4dor3");
});

test("a new login gets a generated password the worker never sees", async () => {
  const fake = new InMemoryFirestore();
  const ctx = context(fake);
  const made = await run<Record<string, unknown>>(prepareNewLogin(ctx) as never, { site: "linkedin.com", username: "me@work.com" });
  assert.equal(made.created, true);
  const secret = await readLoginSecret(ctx.adminDb, "alice", "linkedin.com");
  assert.ok(secret && secret.password.length >= 24);
  assert.ok(!JSON.stringify(made).includes(secret.password));
  const second = await run<{ created: boolean }>(prepareNewLogin(ctx) as never, { site: "linkedin.com", username: "other@work.com" });
  assert.equal(second.created, false, "it never replaces a login that already exists");
});

test("recording replies tells the worker when to report", async () => {
  const ctx = context(new InMemoryFirestore());
  let message = "";
  for (let index = 0; index < INSIGHT_THRESHOLD; index += 1) {
    const result = await run<{ message: string }>(recordReplyFeedback(ctx) as never, {
      about: `investor ${index}`, sentiment: "negative", quote: "no users", lesson: "no users yet",
    });
    message = result.message;
  }
  assert.match(message, /askOwner/);
});

test("every task can reach its owner, whatever abilities it was given", () => {
  const access = resolveMissionCapabilityAccess(
    {
      tool_access: "selected",
      mcp_access: "selected",
      ability_ids: ["documents"],
      tool_names: ["generateDocument"],
      mcp_server_ids: [],
      browser_access: "public_web",
      browser_domains: [],
      local_folder_ids: [],
    } as never,
    {
      availableAbilityIds: BUILT_IN_ABILITY_IDS,
      availableToolNames: ["generateDocument", "searchWeb", ...OWNER_CONTACT_TOOL_NAMES],
      connectedMcpServerIds: [],
    }
  );
  for (const name of OWNER_CONTACT_TOOL_NAMES) assert.ok(access.allowedToolNames.includes(name), `${name} is allowed`);
  assert.ok(access.builtInAbilityIds.includes("owner-contact"));
  assert.ok(!access.allowedToolNames.includes("searchWeb"), "nothing else was widened");
});

test("none of these tools can touch the outside world without the existing gates", () => {
  for (const name of OWNER_CONTACT_TOOL_NAMES) {
    const risk = getNativeMissionToolRisk(name);
    assert.ok(risk === "read" || risk === "draft", `${name} is classified (${String(risk)}) as private, never a write, publish or spend`);
  }
});
