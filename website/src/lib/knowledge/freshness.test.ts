import assert from "node:assert/strict";
import test from "node:test";

import { evaluateKnowledgeFreshness } from "./freshness";

test("knowledge freshness prefers source update time and marks old sources stale", () => {
  const now = new Date("2025-02-01T00:00:00.000Z");
  assert.equal(
    evaluateKnowledgeFreshness(
      {
        updatedAt: "2025-02-01T00:00:00.000Z",
        sourceUpdatedAt: "2024-12-01T00:00:00.000Z",
      },
      now
    ),
    "stale"
  );
});
