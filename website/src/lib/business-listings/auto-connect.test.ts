import assert from "node:assert/strict";
import test from "node:test";

import { candidateSpecUrls, draftFromSpec, fallbackDraft, parseApiSpec } from "./auto-connect";

const SPEC = JSON.stringify({
  openapi: "3.0.0",
  info: { title: "Acme API", description: "Orders and invoices." },
  servers: [{ url: "/v1" }],
  components: { securitySchemes: { key: { type: "apiKey", in: "header", name: "X-Api-Key" } } },
  paths: {
    "/orders": { get: { summary: "List orders" }, post: { summary: "Create order" } },
    "/orders/{id}": { delete: { summary: "Cancel order" } },
  },
});

test("builds spec candidates for the site and the api address", () => {
  const urls = candidateSpecUrls("https://acme.example/app", "https://api.acme.example/v1");
  assert.ok(urls.includes("https://api.acme.example/v1/openapi.json"));
  assert.ok(urls.includes("https://acme.example/openapi.json"));
  assert.equal(new Set(urls).size, urls.length);
});

test("rejects non-http addresses", () => {
  assert.deepEqual(candidateSpecUrls("ftp://acme.example"), []);
});

test("reads an OpenAPI document into a draft", () => {
  const spec = parseApiSpec(SPEC, "https://acme.example/openapi.json");
  assert.equal(spec?.operationCount, 3);
  const draft = draftFromSpec(spec!, "https://acme.example/openapi.json", "Acme");
  assert.equal(draft.specFound, true);
  assert.equal(draft.endpointUrl, "https://acme.example/v1");
  assert.equal(draft.authHeader, "X-Api-Key");
  assert.equal(draft.authScheme, "");
  assert.ok(draft.guide.includes("GET /orders — List orders"));
  assert.ok(draft.guide.length >= 40);
  assert.ok(draft.agentPrompt.length >= 20);
});

test("ignores documents that are not API descriptions", () => {
  assert.equal(parseApiSpec("<html></html>", "https://a.example/x"), null);
  assert.equal(parseApiSpec('{"paths":{}}', "https://a.example/x"), null);
  assert.equal(parseApiSpec('{"openapi":"3.0.0","paths":{}}', "https://a.example/x"), null);
});

test("falls back to a bearer draft that still passes the length rules", () => {
  const draft = fallbackDraft({ name: "Acme", summary: null, endpointUrl: "https://acme.example" });
  assert.equal(draft.specFound, false);
  assert.equal(draft.authScheme, "Bearer");
  assert.ok(draft.agentPrompt.length >= 20);
  assert.ok(draft.guide.length >= 40);
});

import { buildAuthHeaders, interpretProbeStatus } from "./auto-connect";

test("reads probe statuses", () => {
  assert.equal(interpretProbeStatus(200).verdict, "ok");
  assert.equal(interpretProbeStatus(401).verdict, "rejected");
  assert.equal(interpretProbeStatus(404).verdict, "reachable");
  assert.equal(interpretProbeStatus(500).verdict, "error");
});

test("builds the auth header from scheme and key", () => {
  assert.deepEqual(buildAuthHeaders("Authorization", "Bearer", "k"), { Authorization: "Bearer k" });
  assert.deepEqual(buildAuthHeaders("X-Api-Key", "", "k"), { "X-Api-Key": "k" });
});
