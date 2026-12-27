import assert from "node:assert/strict";
import test from "node:test";

import { prioritizeGitHubWorkItem } from "./insights";

test("GitHub prioritization elevates stale security issues", () => {
  const priority = prioritizeGitHubWorkItem(
    {
      repo_full_name: "rearvy/example",
      issue_number: 4,
      title: "Security regression",
      state: "open",
      html_url: "https://github.com/rearvy/example/issues/4",
      labels: ["security"],
      comments_count: 12,
      updated_at_source: "2024-01-01T00:00:00.000Z",
      is_pull_request: false,
    },
    new Date("2025-01-01T00:00:00.000Z")
  );

  assert.equal(priority.score, 100);
  assert.deepEqual(priority.reason, [
    "Security-related work.",
    "High community discussion.",
    "No update in 30 days.",
  ]);
});
