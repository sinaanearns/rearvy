import assert from "node:assert/strict";
import test from "node:test";

import type {
  GmailComposePayload,
  GmailSendAsOption,
} from "./compose-shared";
import { buildRawMessage, readGmailApiPayload } from "./server";

test("readGmailApiPayload returns JSON objects", async () => {
  const response = new Response(JSON.stringify({ id: "draft-1" }), {
    headers: { "content-type": "application/json" },
  });

  assert.deepEqual(await readGmailApiPayload(response), { id: "draft-1" });
});

test("readGmailApiPayload falls back for malformed and non-object JSON", async () => {
  assert.deepEqual(await readGmailApiPayload(new Response("not-json")), {});
  assert.deepEqual(await readGmailApiPayload(new Response("[]")), {});
  assert.deepEqual(await readGmailApiPayload(new Response('"ok"')), {});
});

test("buildRawMessage preserves Gmail reply threading headers", () => {
  const payload: GmailComposePayload = {
    to: ["buyer@example.com"],
    cc: [],
    bcc: [],
    subject: "Re: Marina Heights viewing",
    body: "Saturday at 3:30 PM works.",
    threadId: "gmail-thread-1",
    inReplyToMessageId: "<original@example.com>",
    references: ["<older@example.com>", "<original@example.com>"],
  };
  const from: GmailSendAsOption = {
    email: "agent@example.com",
    displayName: "Agent",
    isPrimary: true,
    isDefault: true,
    replyToAddress: null,
  };

  const raw = buildRawMessage(payload, from);
  const decoded = Buffer.from(
    raw.replace(/-/g, "+").replace(/_/g, "/"),
    "base64"
  ).toString("utf8");

  assert.match(decoded, /In-Reply-To: <original@example\.com>/);
  assert.match(
    decoded,
    /References: <older@example\.com> <original@example\.com>/
  );
});
