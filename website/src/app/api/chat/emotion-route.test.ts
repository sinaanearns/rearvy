import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import type { DecodedIdToken } from "firebase-admin/auth";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { POST } from "./route";

type StoredDoc = Record<string, unknown>;

function applyDotUpdate(target: StoredDoc, patch: Record<string, unknown>) {
  for (const [key, value] of Object.entries(patch)) {
    const parts = key.split(".");
    let cursor: Record<string, unknown> = target;
    for (let index = 0; index < parts.length - 1; index += 1) {
      const part = parts[index];
      const existing = cursor[part];
      if (!existing || typeof existing !== "object" || Array.isArray(existing)) {
        cursor[part] = {};
      }
      cursor = cursor[part] as Record<string, unknown>;
    }
    const leaf = parts[parts.length - 1];
    if (value && typeof value === "object" && (value as { constructor?: { name?: string } }).constructor?.name === "DeleteTransform") {
      delete cursor[leaf];
    } else {
      cursor[leaf] = structuredClone(value);
    }
  }
}

function createMockFirestore() {
  const collections = new Map<string, Map<string, StoredDoc>>();
  let autoIdSeq = 0;

  const ensureCollection = (name: string) => {
    let col = collections.get(name);
    if (!col) {
      col = new Map<string, StoredDoc>();
      collections.set(name, col);
    }
    return col;
  };

  const makeDocRef = (name: string, id?: string) => {
    const docId = id ?? `auto-doc-${++autoIdSeq}`;
    const ref = {
      id: docId,
      path: `${name}/${docId}`,
      get: async () => {
        const data = ensureCollection(name).get(docId);
        return {
          exists: data !== undefined,
          id: docId,
          ref,
          data: () => (data ? structuredClone(data) : undefined),
        };
      },
      set: async (data: StoredDoc, options?: { merge?: boolean }) => {
        const col = ensureCollection(name);
        if (options?.merge && col.has(docId)) {
          const prev = col.get(docId)!;
          col.set(docId, { ...prev, ...structuredClone(data) });
        } else {
          col.set(docId, { ...structuredClone(data), id: docId });
        }
      },
      update: async (patch: Record<string, unknown>) => {
        const col = ensureCollection(name);
        const current = col.get(docId) ?? { id: docId };
        applyDotUpdate(current, patch);
        col.set(docId, current);
      },
      delete: async () => {
        ensureCollection(name).delete(docId);
      },
    };
    return ref;
  };

  const makeQuery = (
    name: string,
    filters: Array<{ field: string; op: string; value: unknown }> = [],
    order?: { field: string; direction: string },
    max?: number
  ) => ({
    where: (field: string, op: string, value: unknown) =>
      makeQuery(name, [...filters, { field, op, value }], order, max),
    orderBy: (field: string, direction = "asc") =>
      makeQuery(name, filters, { field, direction }, max),
    limit: (value: number) => makeQuery(name, filters, order, value),
    get: async () => {
      const col = ensureCollection(name);
      let rows = [...col.entries()].filter(([, doc]) =>
        filters.every(({ field, op, value }) => {
          const actual = field.split(".").reduce<unknown>(
            (acc, part) => (acc && typeof acc === "object" ? (acc as Record<string, unknown>)[part] : undefined),
            doc
          );
          if (op === "==") return actual === value;
          if (op === "in" && Array.isArray(value)) return value.includes(actual);
          if (op === ">=" && typeof actual === "string" && typeof value === "string") return actual >= value;
          if (op === ">=" && typeof actual === "number" && typeof value === "number") return actual >= value;
          return true;
        })
      );
      if (order) {
        rows.sort(([, a], [, b]) => {
          const av = String(a[order.field] ?? "");
          const bv = String(b[order.field] ?? "");
          return order.direction === "desc" ? bv.localeCompare(av) : av.localeCompare(bv);
        });
      }
      if (typeof max === "number") {
        rows = rows.slice(0, max);
      }
      const docs = rows.map(([docId, data]) => {
        const ref = makeDocRef(name, docId);
        return {
          id: docId,
          exists: true,
          ref,
          data: () => structuredClone(data),
        };
      });
      return { empty: docs.length === 0, size: docs.length, docs };
    },
    doc: (docId?: string) => makeDocRef(name, docId),
  });

  return {
    collections,
    ensureCollection,
    collection: (name: string) => ({
      add: async (data: StoredDoc) => {
        const ref = makeDocRef(name);
        await ref.set(data);
        return ref;
      },
      doc: (docId?: string) => makeDocRef(name, docId),
      where: (field: string, op: string, value: unknown) => makeQuery(name, [{ field, op, value }]),
      orderBy: (field: string, direction = "asc") => makeQuery(name, [], { field, direction }),
      limit: (value: number) => makeQuery(name, [], undefined, value),
      get: async () => makeQuery(name).get(),
    }),
    batch: () => {
      const ops: Array<() => Promise<void>> = [];
      return {
        set: (ref: { set: (d: StoredDoc, o?: { merge?: boolean }) => Promise<void> }, data: StoredDoc, opts?: { merge?: boolean }) => {
          ops.push(() => ref.set(data, opts));
        },
        update: (ref: { update: (p: Record<string, unknown>) => Promise<void> }, patch: Record<string, unknown>) => {
          ops.push(() => ref.update(patch));
        },
        delete: (ref: { delete: () => Promise<void> }) => {
          ops.push(() => ref.delete());
        },
        commit: async () => {
          for (const op of ops) await op();
        },
      };
    },
    runTransaction: async <T>(fn: (tx: unknown) => Promise<T>) => {
      const tx = {
        get: async (target: { get: () => Promise<unknown> }) => target.get(),
        set: (ref: { set: (d: StoredDoc, o?: { merge?: boolean }) => Promise<void> }, data: StoredDoc, opts?: { merge?: boolean }) =>
          void ref.set(data, opts),
        update: (ref: { update: (p: Record<string, unknown>) => Promise<void> }, patch: Record<string, unknown>) =>
          void ref.update(patch),
        delete: (ref: { delete: () => Promise<void> }) => void ref.delete(),
      };
      return fn(tx);
    },
  };
}

function buildOpenAIStreamResponse(text: string): Response {
  const chunks = [
    `data: ${JSON.stringify({
      id: "cmpl-test",
      object: "chat.completion.chunk",
      created: 1700000000,
      model: "meta/llama-3.1-8b-instruct",
      choices: [{ index: 0, delta: { role: "assistant", content: text.slice(0, 5) }, finish_reason: null }],
    })}\n\n`,
    `data: ${JSON.stringify({
      id: "cmpl-test",
      object: "chat.completion.chunk",
      created: 1700000000,
      model: "meta/llama-3.1-8b-instruct",
      choices: [{ index: 0, delta: { content: text.slice(5) }, finish_reason: null }],
    })}\n\n`,
    `data: ${JSON.stringify({
      id: "cmpl-test",
      object: "chat.completion.chunk",
      created: 1700000000,
      model: "meta/llama-3.1-8b-instruct",
      choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
    })}\n\n`,
    "data: [DONE]\n\n",
  ];
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const chunk of chunks) {
          controller.enqueue(encoder.encode(chunk));
        }
        controller.close();
      },
    }),
    {
      status: 200,
      headers: { "Content-Type": "text/event-stream; charset=utf-8" },
    }
  );
}

function parseUiSseEvents(bodyText: string): Array<Record<string, unknown>> {
  const events: Array<Record<string, unknown>> = [];
  for (const line of bodyText.split(/\r?\n/)) {
    if (!line.startsWith("data: ")) continue;
    const raw = line.slice(6).trim();
    if (!raw || raw === "[DONE]") continue;
    try {
      events.push(JSON.parse(raw) as Record<string, unknown>);
    } catch {
      // ignore non-JSON events
    }
  }
  return events;
}

test("POST /api/chat injects mood prompt, strips [[react:...]], persists assistantReaction, and forwards prior userReaction", async (t) => {
  const prevEnv = {
    NVIDIA_API_KEY: process.env.NVIDIA_API_KEY,
    AI_ROUTER_MODE: process.env.AI_ROUTER_MODE,
    FREE_CLOUD_AI_ENABLED: process.env.FREE_CLOUD_AI_ENABLED,
  };
  process.env.NVIDIA_API_KEY = "nvapi-test-key";
  process.env.AI_ROUTER_MODE = "heuristic";
  process.env.FREE_CLOUD_AI_ENABLED = "false";

  t.after(() => {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  const db = createMockFirestore();
  const chatId = "chat-emotion-1";
  const userMsg1Id = "user-msg-1";
  const userMsg2Id = "user-msg-2";

  await db.collection(COLLECTIONS.PROFILES).doc("user-1").set({
    id: "user-1",
    subscription_plan: "free",
    company_name: "Acme",
  });
  await db.collection(COLLECTIONS.CHATS).doc(chatId).set({
    id: chatId,
    user_id: "user-1",
    title: "Emotion Test",
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  });

  t.mock.method(adminAuth, "verifyIdToken", async (uid: string) => ({ uid }) as DecodedIdToken);
  t.mock.method(adminDb, "collection", db.collection as unknown as typeof adminDb.collection);
  t.mock.method(adminDb, "batch", db.batch as unknown as typeof adminDb.batch);
  t.mock.method(adminDb, "runTransaction", db.runTransaction as unknown as typeof adminDb.runTransaction);

  const capturedPayloads: Array<{ messages: Array<{ role: string; content: unknown }> }> = [];
  let nextModelReply = "[[react:😡]] Watch your tone — 81 minus 24 is 57.";

  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("/chat/completions")) {
      const parsed = JSON.parse(String(init?.body ?? "{}")) as {
        messages: Array<{ role: string; content: unknown }>;
      };
      capturedPayloads.push(parsed);
      return buildOpenAIStreamResponse(nextModelReply);
    }
    return new Response("Not found", { status: 404 });
  });

  // Turn 1: Hostile prompt -> model emits [[react:😡]] split across stream chunks
  const req1 = new NextRequest("http://localhost/api/chat", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer user-1",
    },
    body: JSON.stringify({
      chatId,
      surface: "chat",
      messages: [
        {
          id: userMsg1Id,
          role: "user",
          content: "You are completely useless garbage, compute 81 minus 24.",
          parts: [{ type: "text", text: "You are completely useless garbage, compute 81 minus 24." }],
        },
      ],
    }),
  });

  const res1 = await POST(req1);
  assert.equal(res1.status, 200);
  const sseText1 = await res1.text();
  const events1 = parseUiSseEvents(sseText1);

  const streamedText1 = events1
    .filter((event) => event.type === "text-delta")
    .map((event) => String(event.delta ?? ""))
    .join("");
  assert.equal(streamedText1, "Watch your tone — 81 minus 24 is 57.");
  assert.ok(!streamedText1.includes("[[react:"), "Streamed text must strip [[react:...]] tag");

  const reactionMetaEvent1 = events1.find(
    (event) =>
      (event.type === "message-metadata" || event.type === "start") &&
      (event.messageMetadata as Record<string, unknown> | undefined)?.userMessageReaction === "😡"
  );
  assert.ok(reactionMetaEvent1, "Expected userMessageReaction=😡 metadata event");

  const systemPrompt1 = capturedPayloads[0]?.messages.find((m) => m.role === "system")?.content;
  assert.equal(typeof systemPrompt1, "string");
  assert.match(String(systemPrompt1), /hostile/i);

  const savedUser1 = db.ensureCollection(COLLECTIONS.MESSAGES).get(userMsg1Id);
  assert.equal((savedUser1?.metadata as Record<string, unknown> | undefined)?.assistantReaction, "😡");

  const savedAssistant1 = [...db.ensureCollection(COLLECTIONS.MESSAGES).values()].find(
    (doc) => doc.role === "assistant" && doc.chat_id === chatId
  );
  assert.ok(savedAssistant1);
  assert.equal(savedAssistant1.content, "Watch your tone — 81 minus 24 is 57.");
  assert.equal((savedAssistant1.metadata as Record<string, unknown> | undefined)?.userMessageReaction, "😡");

  // Simulate the user reacting ❤️ to the assistant message before Turn 2
  await db.collection(COLLECTIONS.MESSAGES).doc(String(savedAssistant1.id)).update({
    "metadata.userReaction": "❤️",
  });

  // Turn 2: Neutral factual follow-up with [[react:NONE]] -> no unwanted 👍 reaction, and prior userReaction is forwarded
  nextModelReply = "[[react:NONE]] 81 - 24 = 57";
  const req2 = new NextRequest("http://localhost/api/chat", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer user-1",
    },
    body: JSON.stringify({
      chatId,
      surface: "chat",
      messages: [
        {
          id: userMsg1Id,
          role: "user",
          content: "You are completely useless garbage, compute 81 minus 24.",
          parts: [{ type: "text", text: "You are completely useless garbage, compute 81 minus 24." }],
        },
        {
          id: String(savedAssistant1.id),
          role: "assistant",
          content: "Watch your tone — 81 minus 24 is 57.",
          parts: [{ type: "text", text: "Watch your tone — 81 minus 24 is 57." }],
          metadata: { userReaction: "❤️" },
        },
        {
          id: userMsg2Id,
          role: "user",
          content: "QA Compute 81 minus 24",
          parts: [{ type: "text", text: "QA Compute 81 minus 24" }],
        },
      ],
    }),
  });

  const res2 = await POST(req2);
  assert.equal(res2.status, 200);
  const sseText2 = await res2.text();
  const events2 = parseUiSseEvents(sseText2);

  const streamedText2 = events2
    .filter((event) => event.type === "text-delta")
    .map((event) => String(event.delta ?? ""))
    .join("");
  assert.equal(streamedText2, "81 - 24 = 57");
  assert.ok(!streamedText2.includes("[[react:"), "Streamed text must strip [[react:NONE]] tag");

  const reactionMeta2 = events2.find(
    (event) =>
      (event.messageMetadata as Record<string, unknown> | undefined)?.userMessageReaction !== undefined &&
      (event.messageMetadata as Record<string, unknown> | undefined)?.userMessageReaction !== null
  );
  assert.equal(reactionMeta2, undefined, "Neutral math request with [[react:NONE]] must not attach a reaction");

  const payload2Json = JSON.stringify(capturedPayloads[1]?.messages ?? []);
  assert.match(payload2Json, /\[User reacted 🩷 to this message\]/);

  const savedUser2 = db.ensureCollection(COLLECTIONS.MESSAGES).get(userMsg2Id);
  assert.equal((savedUser2?.metadata as Record<string, unknown> | undefined)?.assistantReaction, undefined);
});

test("a fresh private chat sends previous work to the model without copying it into stored user text", async t => {
  const db = createMockFirestore();
  const original = { ...process.env };
  for (const key of ["NVIDIA_API_KEY", "AI_ROUTER_MODE", "FREE_CLOUD_AI_ENABLED", "MEMPALACE_ENABLED"]) {
    t.after(() => {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    });
  }
  process.env.NVIDIA_API_KEY = "nvapi-test-key";
  process.env.AI_ROUTER_MODE = "heuristic";
  process.env.FREE_CLOUD_AI_ENABLED = "false";
  process.env.MEMPALACE_ENABLED = "false";
  const uid = "history-owner";
  await db.collection(COLLECTIONS.CHATS).doc("prior").set({
    user_id: uid, title: "Client demo", updated_at: "2026-12-01T08:00:00Z",
  });
  await db.collection(COLLECTIONS.MESSAGES).doc("old-request").set({
    chat_id: "prior", role: "user", content: "Draft a demo for the Halcyon client", created_at: "2026-12-01T07:58:00Z",
  });
  await db.collection(COLLECTIONS.MESSAGES).doc("old-reply").set({
    chat_id: "prior", role: "assistant", content: "The draft needs an opening scene", created_at: "2026-12-01T07:59:00Z",
  });
  t.mock.method(adminAuth, "verifyIdToken", async () => ({ uid }) as DecodedIdToken);
  t.mock.method(adminDb, "collection", db.collection as unknown as typeof adminDb.collection);
  t.mock.method(adminDb, "batch", db.batch as unknown as typeof adminDb.batch);
  t.mock.method(adminDb, "runTransaction", db.runTransaction as unknown as typeof adminDb.runTransaction);
  const captured: Array<{role:string; content:unknown}> = [];
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    if (!String(input).includes("/chat/completions")) return new Response(null,{status:404});
    captured.push(...JSON.parse(String(init?.body)).messages);
    return buildOpenAIStreamResponse("The demo needs an opening scene.");
  });
  const text = "What were we working on earlier?";
  const response = await POST(new NextRequest("http://localhost/api/chat", {
    method: "POST", headers: { Authorization: "Bearer fixture", "Content-Type":"application/json" },
    body: JSON.stringify({messages:[{id:"new-request",role:"user",parts:[{type:"text",text}]}]}),
  }));
  assert.equal(response.status,200);
  await response.text();
  const user = JSON.stringify(captured.filter(m=>m.role==="user"));
  assert.match(user,/Halcyon/);
  assert.match(user,/opening scene/);
  assert.doesNotMatch(JSON.stringify(captured.filter(m=>m.role==="system")),/Halcyon/);
  assert.equal(db.ensureCollection(COLLECTIONS.MESSAGES).get("new-request")?.content,text);
});
