import assert from "node:assert/strict";
import test from "node:test";

import { claimAgentReply, listAgentStoredMessages, saveAgentUserMessage } from "./agent-conversation";
import { InMemoryFirestore } from "./in-memory-firestore";
import { answerAgentMessage } from "./agent-reply-service";

const coworker = { id: "w1", name: "Aro", title: "Researcher", role: "", ability_ids: null, ai_providers: undefined, is_default: false } as never;
const clientId = "a7e90945-0668-43bb-b28d-25c0205bf05e";

test("a stopped reply saves nothing and releases its claim so the message can be answered again", async () => {
  const db = new InMemoryFirestore().asFirestore();
  const message = await saveAgentUserMessage(db, "owner", { clientId, text: "find me clients for rearvy", coworkerId: "w1" });
  const stopped = new AbortController();
  stopped.abort();

  await assert.rejects(
    answerAgentMessage({ db, userId: "owner", userMessage: message, coworker, respondDirectly: true, signal: stopped.signal }),
    (error: unknown) => (error as Error).name === "AbortError"
  );

  const saved = await listAgentStoredMessages(db, "owner");
  assert.equal(saved.some((item) => item.role === "agent"), false, "no reply is saved for a stopped message");
  assert.equal(saved.filter((item) => item.role === "user").length, 1, "the owner's message itself is kept");
  const claim = await claimAgentReply(db, "owner", message.id);
  assert.equal(claim.state, "claimed", "the lease was released, so the message is not stuck as pending");
});
