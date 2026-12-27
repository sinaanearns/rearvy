import assert from "node:assert/strict";
import test from "node:test";

import { COLLECTIONS } from "@/lib/firebase/schema";
import type { HttpGateway, HttpRequestSpec } from "@/lib/flows/services-types";
import { generateEncryptionKey } from "@/lib/utils/encryption";
import { InMemoryFirestore } from "../agent/in-memory-firestore";
import {
  ApiKeyVaultError,
  deleteApiKey,
  listApiKeyHandles,
  maskKey,
  requestWithApiKey,
  saveApiKey,
} from "./api-key-vault";

process.env.INTEGRATION_ENCRYPTION_KEY = process.env.INTEGRATION_ENCRYPTION_KEY || generateEncryptionKey();

const KEY = "sk-test-abcdef1234567890WXYZ";

function setup() {
  const fake = new InMemoryFirestore();
  const sent: HttpRequestSpec[] = [];
  let reply: unknown = { ok: true };
  const gateway: HttpGateway = {
    async request(spec) {
      sent.push(spec);
      return {
        status: 200,
        ok: true,
        headers: {},
        body: reply,
        url: spec.url,
        bytes: 10,
        durationMs: 1,
      };
    },
  };
  return {
    fake,
    db: fake.asFirestore(),
    sent,
    gateway,
    setReply: (value: unknown) => {
      reply = value;
    },
  };
}

test("a saved key is encrypted at rest and listed without the secret", async () => {
  const { db, fake } = setup();
  const handle = await saveApiKey(db, "alice", { name: "OpenAI", domain: "https://api.openai.com/v1", key: KEY });
  assert.equal(handle.domain, "api.openai.com");
  assert.equal(handle.hint, "WXYZ");
  assert.deepEqual(handle.placement, { kind: "bearer" });
  const stored = JSON.stringify(fake.all(COLLECTIONS.WORK_API_KEYS));
  assert.ok(!stored.includes(KEY), "the key is never stored in plain text");
  const listed = await listApiKeyHandles(db, "alice");
  assert.equal(listed.length, 1);
  assert.ok(!JSON.stringify(listed).includes(KEY));
  assert.deepEqual(await listApiKeyHandles(db, "bob"), [], "another user sees nothing");
});

test("a request gets the key attached on the server, as the API expects it", async () => {
  const { db, sent, gateway } = setup();
  await saveApiKey(db, "alice", { name: "OpenAI", domain: "api.openai.com", key: KEY });
  await saveApiKey(db, "alice", {
    name: "Maps",
    domain: "googleapis.com",
    key: KEY,
    placement: { kind: "query", name: "key" },
  });
  await saveApiKey(db, "alice", {
    name: "Anthropic",
    domain: "api.anthropic.com",
    key: KEY,
    placement: { kind: "header", name: "x-api-key" },
  });

  await requestWithApiKey(db, "alice", { keyName: "openai", method: "GET", url: "https://api.openai.com/v1/models" }, { gateway });
  assert.equal(sent[0].headers.authorization, `Bearer ${KEY}`);
  assert.equal(sent[0].followRedirects, false, "a redirect could carry the key elsewhere");

  const maps = await requestWithApiKey(
    db,
    "alice",
    { keyName: "Maps", method: "GET", url: "https://maps.googleapis.com/maps/api/geocode/json" },
    { gateway }
  );
  assert.equal(sent[1].query.key, KEY);
  assert.ok(!maps.url.includes(KEY), "the returned URL does not echo a query key");

  await requestWithApiKey(
    db,
    "alice",
    {
      keyName: "Anthropic",
      method: "POST",
      url: "https://api.anthropic.com/v1/messages",
      json: { hi: 1 },
      headers: { "X-API-Key": "model-chosen", authorization: "Bearer stolen" },
    },
    { gateway }
  );
  assert.equal(sent[2].headers["x-api-key"], KEY);
  assert.equal(sent[2].headers["X-API-Key"], undefined, "a model cannot override the key's header");
  assert.equal(sent[2].headers.authorization, undefined);
  assert.deepEqual(sent[2].body, { kind: "json", value: { hi: 1 } });
});

test("a key is never sent to another domain or over plain HTTP", async () => {
  const { db, sent, gateway } = setup();
  await saveApiKey(db, "alice", { name: "OpenAI", domain: "api.openai.com", key: KEY });
  for (const url of [
    "https://evil.example.com/collect",
    "https://api.openai.com.evil.com/x",
    "http://api.openai.com/v1/models",
    "https://user:pass@api.openai.com/v1",
  ]) {
    await assert.rejects(
      requestWithApiKey(db, "alice", { keyName: "OpenAI", method: "GET", url }, { gateway }),
      ApiKeyVaultError,
      url
    );
  }
  assert.equal(sent.length, 0);
});

test("a response that echoes the key is masked before the model sees it", async () => {
  const { db, gateway, setReply } = setup();
  await saveApiKey(db, "alice", { name: "OpenAI", domain: "api.openai.com", key: KEY });
  setReply({ echo: `your key is ${KEY}`, nested: [encodeURIComponent(KEY)] });
  const result = await requestWithApiKey(
    db,
    "alice",
    { keyName: "OpenAI", method: "GET", url: "https://api.openai.com/v1/me" },
    { gateway }
  );
  assert.ok(!JSON.stringify(result).includes(KEY));
  assert.match(JSON.stringify(result.body), /\[api key\]/);
  assert.equal(maskKey("plain", KEY), "plain");
});

test("an unknown key, another user's key, and invalid input are refused", async () => {
  const { db, gateway } = setup();
  await saveApiKey(db, "alice", { name: "OpenAI", domain: "api.openai.com", key: KEY });
  await assert.rejects(
    requestWithApiKey(db, "bob", { keyName: "OpenAI", method: "GET", url: "https://api.openai.com/v1" }, { gateway }),
    /No saved API key/
  );
  await assert.rejects(saveApiKey(db, "alice", { name: "", domain: "api.x.com", key: KEY }), ApiKeyVaultError);
  await assert.rejects(saveApiKey(db, "alice", { name: "X", domain: "not a domain", key: KEY }), ApiKeyVaultError);
  await assert.rejects(saveApiKey(db, "alice", { name: "X", domain: "api.x.com", key: "has space" }), ApiKeyVaultError);
  await assert.rejects(
    saveApiKey(db, "alice", { name: "X", domain: "api.x.com", key: KEY, placement: { kind: "header", name: "Host" } }),
    ApiKeyVaultError
  );
});

test("deleting a key removes it, and only its owner can", async () => {
  const { db } = setup();
  const handle = await saveApiKey(db, "alice", { name: "OpenAI", domain: "api.openai.com", key: KEY });
  await assert.rejects(deleteApiKey(db, "bob", handle.id), /not found/);
  await deleteApiKey(db, "alice", handle.id);
  assert.deepEqual(await listApiKeyHandles(db, "alice"), []);
});
