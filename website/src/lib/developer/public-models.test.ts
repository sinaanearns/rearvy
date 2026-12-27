import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_PUBLIC_MODEL,
  PUBLIC_API_MODEL_CATALOG,
  PUBLIC_MODELS,
  resolvePublicModel,
  serializePublicModel,
} from "./public-models.ts";

test("every public model is owned by Rearvy and named for Rearvy", () => {
  assert.deepEqual(PUBLIC_MODELS.map((model) => model.id), ["rearvy"]);
  assert.equal(PUBLIC_MODELS[0]?.name, "Rearvy");
  for (const model of PUBLIC_MODELS) {
    assert.equal(model.owned_by, "Rearvy");
    assert.equal(model.id, "rearvy");
  }
});

test("the public catalog exposes one unified Rearvy model", () => {
  assert.deepEqual(PUBLIC_API_MODEL_CATALOG.map((model) => model.id), ["rearvy"]);
  assert.ok(PUBLIC_API_MODEL_CATALOG[0]?.capabilities.includes("embeddings"));
  assert.ok(PUBLIC_API_MODEL_CATALOG[0]?.capabilities.includes("image_generation"));
});

test("serialized models never leak internal routing fields", () => {
  const serialized = serializePublicModel(PUBLIC_MODELS[0]) as Record<string, unknown>;
  assert.equal(serialized.tier, undefined);
  assert.equal(serialized.task, undefined);
  assert.equal(serialized.id, "rearvy");
});

test("legacy model ids resolve to the single Rearvy model", () => {
  for (const requested of [
    "rearvy",
    "rearvy-auto",
    "rearvy-general",
    "rearvy-expert",
    "auto",
  ]) {
    const resolved = resolvePublicModel(requested);
    assert.equal(resolved.model.id, "rearvy", `${requested} should map to rearvy`);
  }
});

test("an omitted model falls back to auto routing", () => {
  assert.equal(resolvePublicModel(undefined).model.id, DEFAULT_PUBLIC_MODEL.id);
  assert.equal(resolvePublicModel("").substituted, false);
});

test("another vendor's model name is served by Rearvy with a notice", () => {
  const resolved = resolvePublicModel("gpt-4o");
  assert.equal(resolved.model.owned_by, "Rearvy");
  assert.equal(resolved.substituted, true);
  assert.match(resolved.notice ?? "", /is not a Rearvy model/);
  assert.match(resolved.notice ?? "", /Rearvy only/);
});

test("an unknown foreign model name lands on Rearvy", () => {
  const resolved = resolvePublicModel("xyz-coder-v2");
  assert.equal(resolved.model.id, "rearvy");
  assert.equal(resolved.substituted, true);
});
