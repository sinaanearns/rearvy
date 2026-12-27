import assert from "node:assert/strict";
import test from "node:test";

import {
  evaluateConnectorHealth,
  normalizeInstallation,
} from "./installation-store";

function installation(overrides: Record<string, unknown> = {}) {
  const result = normalizeInstallation("installation_1", {
    user_id: "user_1",
    connector_definition_id: "definition_1",
    connector_id: "crm",
    connector_version: "1.0.0",
    status: "active",
    access_token_enc: "encrypted",
    token_iv: "iv",
    granted_scopes: ["contacts.read"],
    granted_capability_ids: ["contacts"],
    created_at: "2026-10-01T00:00:00.000Z",
    updated_at: "2026-10-01T00:00:00.000Z",
    ...overrides,
  });
  assert.ok(result);
  return result;
}

test("connector health reports missing permissions and reconnect guidance", () => {
  const health = evaluateConnectorHealth(
    installation(),
    ["contacts.read", "contacts.write"],
    new Date("2026-10-02T00:00:00.000Z")
  );

  assert.equal(health.status, "needs_reconnect");
  assert.deepEqual(health.missingScopes, ["contacts.write"]);
  assert.equal(health.action, "reconnect");
});

test("connector health warns before an access token expires", () => {
  const health = evaluateConnectorHealth(
    installation({
      token_expires_at: "2026-10-05T00:00:00.000Z",
    }),
    [],
    new Date("2026-10-02T00:00:00.000Z")
  );

  assert.equal(health.status, "expiring");
});
