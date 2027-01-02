import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import type { DocumentReference, DocumentData } from "firebase-admin/firestore";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { InMemoryFirestore } from "@/lib/work/agent/in-memory-firestore";
import { POST } from "./route";

test("chat uses verified names, persists corrections across new chats and isolates accounts", async (t) => {
  const db = new InMemoryFirestore();
  const store = db.asFirestore();
  let uid = "alice";
  const previous = process.env.FREE_CLOUD_AI_ENABLED;
  process.env.FREE_CLOUD_AI_ENABLED = "0";
  t.after(() => {
    if (previous === undefined) delete process.env.FREE_CLOUD_AI_ENABLED;
    else process.env.FREE_CLOUD_AI_ENABLED = previous;
  });
  t.mock.method(adminAuth, "verifyIdToken", async () => ({
    uid,
    name: uid === "alice" ? "Google Name" : "Bea",
  }));
  t.mock.method(adminDb, "collection", (key: string) => {
    const collection = store.collection(key);
    const ref = collection.doc.bind(collection);
    collection.doc = (id?: string) => {
      const doc = id ? ref(id) : ref();
      doc.update = async (data) => {
        if (typeof data !== "object") throw Error("Expected update fields");
        return doc.set(data, { merge: true });
      };
      return doc;
    };
    collection.add = async (data) => {
      const doc = collection.doc();
      await doc.set(data);
      return doc;
    };
    return collection;
  });
  t.mock.method(adminDb, "runTransaction", store.runTransaction.bind(store));
  t.mock.method(adminDb, "batch", () => {
    const batch = store.batch();
    return Object.assign(batch, {
      update: (ref: DocumentReference, data: DocumentData) =>
        batch.set(ref, data, { merge: true }),
    });
  });
  await store
    .collection(COLLECTIONS.PROFILES)
    .doc(uid)
    .set({ full_name: "Alice Smith" });
  await store
    .collection(COLLECTIONS.CHATS)
    .doc("existing")
    .set({ user_id: uid, participant_ids: [uid], title: "Earlier work" });
  async function send(text: string, chatId?: string) {
    const res = await POST(
      new NextRequest("http://localhost:3000/api/chat", {
        method: "POST",
        headers: {
          Authorization: "Bearer fixture",
          "Content-Type": "application/json",
          "User-Agent": "Electron",
        },
        body: JSON.stringify({
          chatId,
          messages: [
            {
              id: crypto.randomUUID(),
              role: "user",
              parts: [{ type: "text", text }],
            },
          ],
        }),
      }),
    );
    const body = await res.text();
    assert.equal(res.status, 200, body.slice(0, 200));
    return body;
  }
  assert.match(
    await send("what is my name", "existing"),
    /Your name is Alice Smith/,
  );
  assert.match(await send("My name is Asha.", "existing"), /autoSavedMemoryId/);
  assert.match(await send("What's my name?"), /Your name is Asha/);
  assert.match(await send("Actually, call me Zoë"), /remember your name/);
  assert.match(
    await send("Do you remember my name?", "existing"),
    /Your name is Zoë/,
  );
  assert.equal(Object.keys(db.all(COLLECTIONS.MEMORIES)).length, 1);
  assert.equal(
    Object.values(db.all(COLLECTIONS.MESSAGES)).filter(
      (m) => m.role === "assistant",
    ).length,
    5,
  );
  for (let i = 0; i < 55; i++) {
    await store
      .collection(COLLECTIONS.MEMORIES)
      .doc("fact-" + i)
      .set({
        user_id: uid,
        content: "Other fact " + i,
        importance: 9,
        is_active: true,
      });
  }
  assert.match(await send("what is my name"), /Your name is Zoë/);
  uid = "bea";
  assert.match(await send("what is my name"), /Your name is Bea/);
});
