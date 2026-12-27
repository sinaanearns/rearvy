import assert from "node:assert/strict";
import test from "node:test";
import {
  AI_MODEL_CATALOG,
  AI_PROVIDER_TASKS,
  MODEL_TASK_ROUTING_POLICY,
  NVIDIA_MODEL_IDS,
  getModelCatalogEntry,
  getTaskModelCandidates,
} from "./model-catalog.ts";

test("model catalog IDs are unique and every router task has a policy", () => {
  const ids = AI_MODEL_CATALOG.map((model) => model.id);
  assert.equal(new Set(ids).size, ids.length);

  assert.deepEqual(
    Object.keys(MODEL_TASK_ROUTING_POLICY).sort(),
    [...AI_PROVIDER_TASKS].sort()
  );

  for (const task of AI_PROVIDER_TASKS) {
    assert.ok(MODEL_TASK_ROUTING_POLICY[task].situation);
    assert.ok(getTaskModelCandidates(task).length > 0);
  }
});

test("automatic policies never select deprecated models", () => {
  const deprecatedIds = new Set<string>(
    AI_MODEL_CATALOG.filter(
      (model) => model.selectionMode === "deprecated"
    ).map((model) => model.id)
  );

  for (const task of AI_PROVIDER_TASKS) {
    for (const modelId of getTaskModelCandidates(task)) {
      assert.equal(
        deprecatedIds.has(modelId),
        false,
        `${task} must not automatically use ${modelId}`
      );
    }
  }
});

test("specialists are assigned to the situations they are strongest at", () => {
  assert.equal(
    getTaskModelCandidates("chat_assistant")[0],
    NVIDIA_MODEL_IDS.nemotronLightning
  );
  assert.equal(
    getTaskModelCandidates("route_selection")[0],
    NVIDIA_MODEL_IDS.nemotronLightning
  );
  assert.equal(
    getTaskModelCandidates("workflow_reasoning")[0],
    NVIDIA_MODEL_IDS.nemotronSuper
  );
  assert.equal(
    getTaskModelCandidates("research_synthesis")[0],
    NVIDIA_MODEL_IDS.nemotronUltra
  );
  assert.equal(
    getTaskModelCandidates("screen_analysis")[0],
    NVIDIA_MODEL_IDS.nemotronOmni
  );
});

test("Kimi is cataloged as a manual long-context specialist", () => {
  const kimi = getModelCatalogEntry(NVIDIA_MODEL_IDS.kimiK2_6);
  assert.equal(kimi?.fullName, "Moonshot AI Kimi K2.6");
  assert.equal(kimi?.selectionMode, "manual");
  assert.ok(kimi?.routeTasks.includes("research_synthesis"));
});
