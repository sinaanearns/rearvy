import assert from "node:assert/strict";
import test from "node:test";

import { InMemoryFirestore } from "./in-memory-firestore";
import {
  agentAttachmentPrefix,
  checkAgentAttachmentUpload,
  describeAgentAttachments,
  normalizeAgentAttachments,
} from "./agent-attachments";
import { AgentConversationError, saveAgentUserMessage } from "./agent-conversation";

const CLIENT = "a7e90945-0668-43bb-b28d-25c0205bf05e";

function attachment(userId: string, id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    name: "notes.txt",
    contentType: "text/plain",
    size: 12,
    url: "https://firebasestorage.googleapis.com/v0/b/x/o/f?alt=media&token=t",
    storagePath: `${agentAttachmentPrefix(userId)}1-${id}-notes.txt`,
    kind: "file",
    ...overrides,
  };
}

test("uploads must be an allowed type, the right size, and look like their claimed type", () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0]);
  assert.equal(checkAgentAttachmentUpload({ contentType: "image/png", size: png.length, buffer: png }), "image/png");
  assert.throws(
    () => checkAgentAttachmentUpload({ contentType: "image/svg+xml", size: 5, buffer: Buffer.from("<svg>") }),
    /not supported/
  );
  assert.throws(
    () => checkAgentAttachmentUpload({ contentType: "application/x-msdownload", size: 5, buffer: Buffer.from("MZ") }),
    /not supported/
  );
  assert.throws(
    () => checkAgentAttachmentUpload({ contentType: "image/png", size: 8, buffer: Buffer.from("<script>") }),
    /do not match/
  );
  assert.throws(
    () => checkAgentAttachmentUpload({ contentType: "text/plain", size: 16 * 1024 * 1024, buffer: Buffer.from("a") }),
    /larger than 15 MB/
  );
  assert.throws(
    () => checkAgentAttachmentUpload({ contentType: "text/plain", size: 0, buffer: Buffer.alloc(0) }),
    /empty/
  );
  assert.throws(
    () => checkAgentAttachmentUpload({ contentType: "text/plain", size: 3, buffer: Buffer.from([0x61, 0, 0x62]) }),
    /do not match/
  );
});

test("a message may only carry files from the sender's own agent folder", () => {
  assert.equal(normalizeAgentAttachments("alice", undefined).length, 0);
  assert.equal(normalizeAgentAttachments("alice", [attachment("alice", "a")]).length, 1);
  assert.throws(
    () => normalizeAgentAttachments("alice", [attachment("bob", "a")]),
    (error) => error instanceof AgentConversationError && /invalid/.test(error.message)
  );
  assert.throws(
    () => normalizeAgentAttachments("alice", [attachment("alice", "a", { storagePath: `${agentAttachmentPrefix("alice")}../bob/x` })]),
    /invalid/
  );
  assert.throws(() => normalizeAgentAttachments("alice", [attachment("alice", "a"), attachment("alice", "a")]), /invalid/);
  assert.throws(() => normalizeAgentAttachments("alice", [{ id: "x" }]), /invalid/);
  assert.throws(
    () => normalizeAgentAttachments("alice", Array.from({ length: 6 }, (_, i) => attachment("alice", `f${i}`))),
    /at most 5/
  );
  assert.throws(() => normalizeAgentAttachments("alice", "nope"), /list/);
});

test("file text is described as untrusted data and unreadable files are only named", () => {
  const files = normalizeAgentAttachments("alice", [
    attachment("alice", "a"),
    attachment("alice", "b", { name: "pic.png", contentType: "image/png", kind: "image" }),
  ]);
  const text = describeAgentAttachments(files, new Map([["a", "hello"]]));
  assert.match(text, /<file_content untrusted="true">\nhello\n/);
  assert.match(text, /pic\.png.*contents are not readable/);
  assert.equal(describeAgentAttachments([]), "");
});

test("saving a message with files is idempotent and refuses a changed file list", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  const files = normalizeAgentAttachments("alice", [attachment("alice", "a")]);
  const first = await saveAgentUserMessage(db, "alice", { clientId: CLIENT, text: "", attachments: files });
  assert.equal(first.attachments.length, 1);
  const again = await saveAgentUserMessage(db, "alice", { clientId: CLIENT, text: "", attachments: files });
  assert.equal(again.id, first.id);
  await assert.rejects(
    saveAgentUserMessage(db, "alice", { clientId: CLIENT, text: "", attachments: [] }),
    /Message must contain text|already used/
  );
  await assert.rejects(
    saveAgentUserMessage(db, "alice", { clientId: CLIENT, text: "x" }),
    /already used/
  );
});
