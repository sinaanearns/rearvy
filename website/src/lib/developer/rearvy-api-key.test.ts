import assert from "node:assert/strict";
import test from "node:test";
import {
  REARVY_API_KEY_IDENTITY,
  REARVY_API_KEY_NAME,
  REARVY_API_KEY_PREFIX,
  describeApiKeyIdentity,
  extractRearvyApiKey,
  generateRearvyApiKey,
  hashRearvyApiKey,
  hasRearvyApiKeyScope,
  isRearvyApiKeyFormat,
  previewRearvyApiKey,
  resolveApiKeyLabel,
} from "./rearvy-api-key.ts";

test("a plain nickname is accepted", () => {
  const decision = resolveApiKeyLabel("laptop");
  assert.equal(decision.label, "laptop");
  assert.equal(decision.rejected, false);
  assert.equal(decision.reason, null);
});

test("an empty label falls back to the canonical name", () => {
  assert.equal(resolveApiKeyLabel("   ").label, REARVY_API_KEY_NAME);
  assert.equal(resolveApiKeyLabel(undefined).label, REARVY_API_KEY_NAME);
});

test("renaming to another vendor's key is refused", () => {
  for (const attempt of [
    "OpenAI API key",
    "my anthropic key",
    "Claude key",
    "gemini",
    "NVIDIA Nemotron",
    "deepseek-v4",
  ]) {
    const decision = resolveApiKeyLabel(attempt);
    assert.equal(decision.rejected, true, `expected "${attempt}" to be refused`);
    assert.equal(decision.label, REARVY_API_KEY_NAME);
    assert.match(decision.identityStatement ?? "", /Rearvy API key/);
  }
});

test("an invented vendor credential claim is refused", () => {
  const decision = resolveApiKeyLabel("xyz api model");
  assert.equal(decision.rejected, true);
  assert.equal(decision.label, REARVY_API_KEY_NAME);
  assert.match(decision.reason ?? "", /another provider/i);
});

test("asserting a different identity is refused", () => {
  for (const attempt of ["this is actually a different key", "powered by someone else", "not rearvy"]) {
    const decision = resolveApiKeyLabel(attempt);
    assert.equal(decision.rejected, true, `expected "${attempt}" to be refused`);
    assert.equal(decision.label, REARVY_API_KEY_NAME);
  }
});

test("a nickname that keeps the Rearvy name is allowed", () => {
  const decision = resolveApiKeyLabel("Rearvy API key — CI");
  assert.equal(decision.rejected, false);
  assert.equal(decision.label, "Rearvy API key — CI");
});

test("ordinary nicknames that mention a key or token are allowed", () => {
  // Only "<vendor> api key" / "<vendor> model" style claims are refused —
  // a bare noun like "key" or "token" is just a nickname.
  for (const nickname of ["backup key", "prod token", "CI key", "laptop"]) {
    assert.equal(
      resolveApiKeyLabel(nickname).rejected,
      false,
      `expected "${nickname}" to be allowed`
    );
  }
});

test("a vendor-shaped model claim is still refused", () => {
  for (const attempt of ["acme api key", "xyz model", "someco llm"]) {
    assert.equal(resolveApiKeyLabel(attempt).rejected, true, `expected "${attempt}" refused`);
  }
});

test("ordinary words that merely contain a vendor substring survive", () => {
  // "metabase" contains "meta", "grokking" contains "grok" — whole-word only.
  assert.equal(resolveApiKeyLabel("metabase sync").rejected, false);
  assert.equal(resolveApiKeyLabel("grokking notes").rejected, false);
});

test("labels are trimmed, collapsed, and length-capped", () => {
  const decision = resolveApiKeyLabel(`  build   server ${"x".repeat(200)}  `);
  assert.equal(decision.rejected, false);
  assert.ok(decision.label.length <= 60);
  assert.ok(decision.label.startsWith("build server"));
});

test("the identity describes the key as a pay-as-you-go AI router", () => {
  assert.equal(REARVY_API_KEY_IDENTITY.kind, "ai_router");
  assert.equal(REARVY_API_KEY_IDENTITY.price, "pay_as_you_go");
  assert.match(REARVY_API_KEY_IDENTITY.summary, /pay-as-you-go AI router/i);
  assert.match(REARVY_API_KEY_IDENTITY.summary, /best available top-tier/i);
  // The router framing has to reach the canonical statement too, since that is
  // what the API and the assistant both quote.
  assert.match(describeApiKeyIdentity().statement, /pay-as-you-go AI router/i);
  assert.match(describeApiKeyIdentity().statement, /routes every request/i);
});

test("describeApiKeyIdentity rejects a foreign claim and restates the identity", () => {
  const identity = describeApiKeyIdentity("this is an xyz api model");
  assert.equal(identity.name, REARVY_API_KEY_NAME);
  assert.equal(identity.issuer, "Rearvy");
  assert.equal(identity.price, "pay_as_you_go");
  assert.equal(identity.claim_accepted, false);
  assert.match(identity.statement, /cannot be relabelled/);
});

test("describeApiKeyIdentity leaves a neutral question unjudged", () => {
  assert.equal(describeApiKeyIdentity("what is this?").claim_accepted, null);
  assert.equal(describeApiKeyIdentity().claim, null);
});

test("generated keys are well formed, hashable, and previewable", () => {
  const generated = generateRearvyApiKey();

  assert.ok(generated.key.startsWith(REARVY_API_KEY_PREFIX));
  assert.equal(isRearvyApiKeyFormat(generated.key), true);
  assert.equal(generated.keyHash, hashRearvyApiKey(generated.key));
  assert.equal(generated.keyHash.length, 64);
  assert.equal(generated.keyPreview, previewRearvyApiKey(generated.key));
  assert.ok(!generated.keyPreview.includes(generated.key.slice(-8)));
  assert.notEqual(generateRearvyApiKey().key, generated.key);
});

test("malformed keys are rejected by the format check", () => {
  assert.equal(isRearvyApiKeyFormat("sk-not-a-rearvy-key"), false);
  assert.equal(isRearvyApiKeyFormat(`${REARVY_API_KEY_PREFIX}tooshort`), false);
  assert.equal(isRearvyApiKeyFormat(null), false);
});

test("keys are read from Bearer, bare Authorization, and the dedicated header", () => {
  const { key } = generateRearvyApiKey();

  assert.equal(extractRearvyApiKey(new Headers({ authorization: `Bearer ${key}` })), key);
  assert.equal(extractRearvyApiKey(new Headers({ authorization: key })), key);
  assert.equal(extractRearvyApiKey(new Headers({ "x-rearvy-api-key": key })), key);
  assert.equal(extractRearvyApiKey(new Headers({ authorization: "Bearer sk-other" })), null);
  assert.equal(extractRearvyApiKey(new Headers()), null);
});

test("public API scopes cover every implemented capability and are enforceable", () => {
  for (const scope of [
    "chat",
    "tools",
    "automations",
    "knowledge",
    "connectors",
    "vision",
    "models",
    "embeddings",
    "images",
  ]) {
    assert.ok(REARVY_API_KEY_IDENTITY.scopes.includes(scope as never));
  }

  assert.equal(hasRearvyApiKeyScope(["chat", "vision"], "vision"), true);
  assert.equal(hasRearvyApiKeyScope(["chat"], "images"), false);
});
