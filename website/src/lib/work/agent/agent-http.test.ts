import assert from "node:assert/strict";
import test from "node:test";

import { agentLimitResponse } from "./agent-http";
import { AgentLimitError } from "./agent-errors";

const NOW = Date.parse("2026-09-10T12:00:00.000Z");

test("a monthly limit is a 429 with a stable code, the reset date, and Retry-After", async () => {
  const response = agentLimitResponse(
    new AgentLimitError("monthly_limit", "You have used your monthly background AI runs.", {
      kind: "background_run",
      limit: 30,
      used: 30,
      resetsAt: "2026-09-11T12:00:00.000Z",
    }),
    NOW
  );

  assert.ok(response);
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("Retry-After"), "86400");
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  assert.deepEqual(await response.json(), {
    error: "You have used your monthly background AI runs.",
    code: "monthly_limit",
    kind: "background_run",
    resetsAt: "2026-09-11T12:00:00.000Z",
    limit: 30,
    used: 30,
  });
});

test("an uninvited account is a 403 without a retry hint", async () => {
  const response = agentLimitResponse(new AgentLimitError("not_invited", "Invite-only."), NOW);

  assert.equal(response?.status, 403);
  assert.equal(response?.headers.get("Retry-After"), null);
});

test("an unverifiable entitlement is a 503, and other errors fall through", () => {
  assert.equal(
    agentLimitResponse(new AgentLimitError("entitlement_unavailable", "Try again."), NOW)?.status,
    503
  );
  assert.equal(agentLimitResponse(new Error("boom"), NOW), null);
  assert.equal(agentLimitResponse("nope", NOW), null);
});
