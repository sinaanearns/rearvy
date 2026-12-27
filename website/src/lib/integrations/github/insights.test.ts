import assert from "node:assert/strict";
import test from "node:test";

import { evaluateGitHubRepositoryHealth } from "./insights";

test("GitHub repository health identifies stale open-source work", () => {
  const health = evaluateGitHubRepositoryHealth(
    {
      archived: false,
      disabled: false,
      pushed_at: "2024-01-01T00:00:00.000Z",
      description: null,
      open_issues_count: 60,
    },
    new Date("2025-01-01T00:00:00.000Z")
  );

  assert.equal(health.status, "needs-attention");
  assert.equal(health.score, 35);
  assert.equal(health.signals.length, 3);
});

test("archived repositories never appear actionable", () => {
  assert.deepEqual(
    evaluateGitHubRepositoryHealth({
      archived: true,
      disabled: false,
      pushed_at: null,
      description: "Legacy project",
      open_issues_count: 0,
    }),
    {
      status: "archived",
      score: 0,
      signals: ["Repository is archived."],
    }
  );
});
