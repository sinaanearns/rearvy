import assert from "node:assert/strict";
import test from "node:test";

import type { ExecutionResult } from "./brain";
import {
  buildExecutionResultText,
  serializeExecutionResult,
} from "./serialization";

function makeResult(overrides: Partial<ExecutionResult> = {}): ExecutionResult {
  return {
    understood: "Research competitors and prepare a summary.",
    plan: null,
    steps: [
      {
        id: "step_1",
        name: "Search the web",
        status: "succeeded",
        result: { ok: true },
      },
    ],
    summary: "Completed all 1 steps.",
    confidence: 0.9,
    needsApproval: false,
    intent: {
      category: "research",
      action: "research competitors",
      parameters: { query: "competitors" },
      confidence: 0.9,
      requiresMultiStep: false,
      sensitivity: "safe",
    },
    ...overrides,
  };
}

test("serializeExecutionResult marks completed executions as successful", () => {
  const output = serializeExecutionResult(makeResult({ status: "completed" }));

  assert.equal(output.ok, true);
  assert.equal(output.execution.status, "completed");
  assert.equal(output.execution.executionKind, "native");
  assert.equal(output.execution.needsApproval, false);
});

test("serializeExecutionResult keeps approval and pending states incomplete", () => {
  const output = serializeExecutionResult(
    makeResult({
      executionId: "native-1",
      status: "waiting",
      needsApproval: true,
      steps: [
        {
          id: "step_1",
          name: "Prepare email",
          status: "awaiting_approval",
        },
      ],
    })
  );

  assert.equal(output.ok, false);
  assert.equal(output.execution.status, "waiting");
  assert.match(buildExecutionResultText(makeResult({ needsApproval: true })), /approve/i);

  const pendingOutput = serializeExecutionResult(
    makeResult({
      status: "completed",
      steps: [
        {
          id: "step_1",
          name: "Still running",
          status: "running",
        },
      ],
    })
  );
  assert.equal(pendingOutput.ok, false);
  assert.equal(pendingOutput.execution.status, "executing");
});

test("serializeExecutionResult exposes recoverable native runs", () => {
  const output = serializeExecutionResult(
    makeResult({
      executionId: "native-recoverable",
      status: "executing",
      resumeAvailable: true,
      steps: [
        {
          id: "step_1",
          name: "Search the web",
          status: "running",
        },
      ],
    }),
  );

  assert.equal(output.ok, false);
  assert.equal(output.execution.resumeAvailable, true);
});

test("serializeExecutionResult preserves the durable research source ledger", () => {
  const source = {
    id: "source_1",
    execution_id: "native-1",
    step_id: "step_1",
    kind: "search_result" as const,
    url: "https://example.com/report",
    title: "Example report",
    source: "example.com",
    snippet: "A public source.",
    content_excerpt: null,
    query: "example report",
    rank: 1,
    status: "retrieved" as const,
    observed_at: "2026-09-09T12:00:00.000Z",
    fetched_at: null,
    fetch_method: null,
  };
  const output = serializeExecutionResult(
    makeResult({ executionId: "native-1", status: "completed", researchSources: [source] }),
  );

  assert.deepEqual(output.execution.researchSources, [source]);
});

test("serializeExecutionResult preserves claim-level source bindings", () => {
  const claim = {
    id: "claim_1",
    execution_id: "native-1",
    step_id: "step_2",
    claim_index: 0,
    claim: "The market expanded.",
    source_ids: ["source_1"],
    support: "supported" as const,
    created_at: "2026-09-09T12:00:00.000Z",
    updated_at: "2026-09-09T12:00:00.000Z",
  };
  const output = serializeExecutionResult(
    makeResult({ executionId: "native-1", researchClaims: [claim] }),
  );

  assert.deepEqual(output.execution.researchClaims, [claim]);
});

test("serializeExecutionResult preserves connector lifecycle and failures", () => {
  const output = serializeExecutionResult(
    makeResult({
      executionId: "connector-1",
      workflowStatus: "partially_completed",
      steps: [
        {
          id: "step_1",
          name: "Create draft",
          status: "failed",
          error: "Connector unavailable",
        },
      ],
    })
  );

  assert.equal(output.ok, false);
  assert.equal(output.execution.executionKind, "connector");
  assert.equal(output.execution.status, "partially_completed");
  assert.equal(output.execution.error, null);
});
