import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import type { DecodedIdToken } from "firebase-admin/auth";
import { FieldValue } from "firebase-admin/firestore";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { PATCH } from "./route";

test("PATCH action=react normalizes, clears, allows participants, and rejects invalid or cross-chat reactions", async (t) => {
  const chatId = "chat-react-1";
  const messageId = "msg-react-1";
  const route = { params: Promise.resolve({ chatId }) };

  t.mock.method(adminAuth, "verifyIdToken", async (uid: string) => ({ uid }) as DecodedIdToken);

  let storedChatId = chatId;
  const messageUpdates: Array<Record<string, unknown>> = [];

  t.mock.method(adminDb, "collection", ((name: string) => ({
    doc: (id: string) => ({
      get: async () => {
        if (name === COLLECTIONS.CHATS && id === chatId) {
          return {
            exists: true,
            id: chatId,
            data: () => ({
              id: chatId,
              user_id: "owner-1",
              participant_ids: ["member-1"],
            }),
          };
        }
        if (name === COLLECTIONS.MESSAGES && id === messageId) {
          return {
            exists: true,
            id: messageId,
            data: () => ({
              id: messageId,
              chat_id: storedChatId,
              role: "assistant",
              content: "Got it.",
            }),
          };
        }
        return { exists: false, id, data: () => undefined };
      },
      update: async (payload: Record<string, unknown>) => {
        if (name === COLLECTIONS.MESSAGES && id === messageId) {
          messageUpdates.push(payload);
        }
      },
    }),
  })) as unknown as typeof adminDb.collection);

  const sendPatch = (uid: string | undefined, body: Record<string, unknown>) =>
    PATCH(
      new NextRequest(`http://localhost/api/dashboard/chats/${chatId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...(uid ? { Authorization: `Bearer ${uid}` } : {}),
        },
        body: JSON.stringify(body),
      }),
      route
    );

  // Unauthenticated
  assert.equal((await sendPatch(undefined, { action: "react", messageId, reaction: "👍" })).status, 401);

  // Unauthorized user
  assert.equal((await sendPatch("outsider", { action: "react", messageId, reaction: "👍" })).status, 403);

  // Cross-chat message guard
  storedChatId = "other-chat";
  assert.equal((await sendPatch("owner-1", { action: "react", messageId, reaction: "👍" })).status, 403);
  storedChatId = chatId;

  // Invalid reaction value
  assert.equal((await sendPatch("owner-1", { action: "react", messageId, reaction: "NOT_A_REACTION" })).status, 400);

  // Owner reacts using name alias -> normalized to emoji
  const aliasRes = await sendPatch("owner-1", { action: "react", messageId, reaction: "angry" });
  assert.equal(aliasRes.status, 200);
  const aliasJson = (await aliasRes.json()) as Record<string, unknown>;
  assert.equal(aliasJson.userReaction, "😡");
  assert.equal(messageUpdates.at(-1)?.["metadata.userReaction"], "😡");

  // Participant reacts with emoji directly
  const participantRes = await sendPatch("member-1", { action: "react", messageId, reaction: "🔥" });
  assert.equal(participantRes.status, 200);
  const participantJson = (await participantRes.json()) as Record<string, unknown>;
  assert.equal(participantJson.userReaction, "🔥");
  assert.equal(messageUpdates.at(-1)?.["metadata.userReaction"], "🔥");

  // Clearing reaction with null removes field via FieldValue.delete()
  const clearRes = await sendPatch("owner-1", { action: "react", messageId, reaction: null });
  assert.equal(clearRes.status, 200);
  const clearJson = (await clearRes.json()) as Record<string, unknown>;
  assert.equal(clearJson.userReaction, null);
  assert.deepEqual(messageUpdates.at(-1)?.["metadata.userReaction"], FieldValue.delete());
});
