import assert from "node:assert/strict";
import test from "node:test";

import { COLLECTIONS, type WorkMission } from "@/lib/firebase/schema";
import type { WorkMissionCycle } from "../mission-runtime-contracts";
import {
  AgentConversationError,
  buildAgentTimeline,
  claimAgentReply,
  listAgentStoredMessages,
  listMissionSteeringNotes,
  releaseAgentReplyClaim,
  saveAgentReply,
  saveAgentUserMessage,
} from "./agent-conversation";
import { InMemoryFirestore } from "./in-memory-firestore";

const clientId = "a7e90945-0668-43bb-b28d-25c0205bf05e";
const mission = {
  id: "task-1",
  user_id: "owner",
  tenant_id: "owner",
  title: "Research leads",
  version: 3,
} as WorkMission;

test("agent conversation saves one owner-scoped message and one reply across retries", async () => {
  const db = new InMemoryFirestore().asFirestore();
  await db.collection(COLLECTIONS.WORK_MISSIONS).doc(mission.id).set(mission);
  const first = await saveAgentUserMessage(db, "owner", {
    clientId,
    text: "  Focus on verified leads  ",
    mission,
    now: "2026-09-30T10:00:00.000Z",
  });
  const repeated = await saveAgentUserMessage(db, "owner", {
    clientId,
    text: "Focus on verified leads",
    mission,
  });
  assert.deepEqual(repeated, first);
  assert.equal(first.client_id, clientId);
  await assert.rejects(
    saveAgentUserMessage(db, "owner", {
      clientId,
      text: "Different text",
      mission,
    }),
    (error) => error instanceof AgentConversationError && error.status === 409
  );
  const claimed = await claimAgentReply(db, "owner", first.id);
  assert.equal(claimed.state, "claimed");
  assert.equal((await claimAgentReply(db, "owner", first.id)).state, "pending");
  if (claimed.state !== "claimed") throw new Error("Expected a reply claim.");
  const reply = await saveAgentReply(
    db, "owner", first, claimed.token, "I saved your task note.",
    "2026-09-30T10:00:01.000Z"
  );
  assert.equal(reply?.reply_to, first.id);
  const completed = await claimAgentReply(db, "owner", first.id);
  assert.equal(completed.state, "complete");
  assert.equal((await listAgentStoredMessages(db, "owner")).length, 2);
  assert.equal((await listAgentStoredMessages(db, "other")).length, 0);
  await assert.rejects(claimAgentReply(db, "other", first.id), AgentConversationError);
});

test("failed reply claims can be released, and old steering notes lose authority", async () => {
  const db = new InMemoryFirestore().asFirestore();
  await db.collection(COLLECTIONS.WORK_MISSIONS).doc(mission.id).set(mission);
  const message = await saveAgentUserMessage(db, "owner", {
    clientId,
    text: "Prioritize verified sources",
    mission,
    now: "2026-09-30T10:00:00.000Z",
  });
  const first = await claimAgentReply(db, "owner", message.id);
  if (first.state !== "claimed") throw new Error("Expected a reply claim.");
  await releaseAgentReplyClaim(db, message.id, first.token);
  const second = await claimAgentReply(db, "owner", message.id);
  assert.equal(second.state, "claimed");
  const notes = await listMissionSteeringNotes(db, mission);
  assert.deepEqual(notes.map((note) => note.text), ["Prioritize verified sources"]);
  assert.deepEqual(await listMissionSteeringNotes(db, { ...mission, version: 4 }), []);
});

test("a task edit racing a message cannot attach the note to the wrong contract", async () => {
  const db = new InMemoryFirestore().asFirestore();
  await db.collection(COLLECTIONS.WORK_MISSIONS).doc(mission.id)
    .set({ ...mission, version: mission.version + 1 });
  await assert.rejects(
    saveAgentUserMessage(db, "owner", { clientId, text: "Focus on verified sources", mission }),
    (error) => error instanceof AgentConversationError && error.status === 409
  );
  assert.deepEqual(await listAgentStoredMessages(db, "owner"), []);
});

test("a task being deleted cannot gain a new conversation message", async () => {
  const db = new InMemoryFirestore().asFirestore();
  await db.collection(COLLECTIONS.WORK_MISSIONS).doc(mission.id)
    .set({ ...mission, deletion_pending: true });
  await assert.rejects(
    saveAgentUserMessage(db, "owner", { clientId, text: "Keep going", mission }),
    (error) => error instanceof AgentConversationError && error.status === 404
  );
  assert.deepEqual(await listAgentStoredMessages(db, "owner"), []);
});

test("task deletion fences a reply whose model call was already in flight", async () => {
  const db = new InMemoryFirestore().asFirestore();
  const missionRef = db.collection(COLLECTIONS.WORK_MISSIONS).doc(mission.id);
  await missionRef.set(mission);
  const message = await saveAgentUserMessage(db, "owner", { clientId, text: "Keep going", mission });
  const claim = await claimAgentReply(db, "owner", message.id);
  if (claim.state !== "claimed") throw new Error("Expected a reply claim.");
  await missionRef.set({ ...mission, deletion_pending: true });
  assert.equal(await saveAgentReply(db, "owner", message, claim.token, "Your reply"), null);
  assert.equal((await listAgentStoredMessages(db, "owner")).length, 1);
});

test("timeline reports recorded cycle status and excludes other owners", () => {
  const cycle = {
    id: "cycle-1",
    mission_id: mission.id,
    user_id: "owner",
    tenant_id: "owner",
    status: "completed",
    summary: "Completed 2 actions and retained 1 evidence candidate.",
    created_at: "2026-09-30T11:00:00.000Z",
    updated_at: "2026-09-30T11:02:00.000Z",
  } as WorkMissionCycle;
  const items = buildAgentTimeline(
    "owner", [], [mission], [cycle, { ...cycle, id: "foreign", user_id: "other" }]
  );
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, "work_update");
  assert.equal(items[0].cycle_status, "completed");
  assert.match(items[0].text, /Completed 2 actions/);
  assert.equal(items[0].created_at, cycle.updated_at);
});
