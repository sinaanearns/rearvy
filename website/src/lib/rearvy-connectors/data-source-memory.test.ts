import assert from "node:assert/strict";
import test from "node:test";
import { extractConnectorDataReferences, queryWithIndexFallback } from "./data-source-memory";
import type { ConnectorCapability, ConnectorManifest } from "./manifest";

const manifest = {
  schemaVersion: "1.0",
  id: "myaicrm",
  displayName: "MyAICrm",
  description: "Customer relationship management.",
  version: "1.0.0",
  publisher: "MyAICrm",
  transport: "webhook",
  privacy: "private",
  capabilities: [],
  requiredScopes: [],
  webhookEvents: [],
} as unknown as ConnectorManifest;

const capability = {
  id: "myaicrm.find-customer",
  name: "Find customer",
  description: "Find current customer records.",
  risk: "read",
  approvalRequired: false,
  inputSchema: { type: "object" },
  outputSchema: { type: "object" },
  businessCapabilities: ["crm"],
  dataReference: {
    itemsPath: "customers",
    entityType: "customer",
    idPath: "id",
    labelPath: "profile.name",
    updatedAtPath: "updated_at",
    sourceOfTruth: true,
  },
} as ConnectorCapability;

test("extracts only bounded source pointers from a connector response", () => {
  const references = extractConnectorDataReferences({
    manifest,
    capability,
    installationId: "install-1",
    output: {
      customers: [
        {
          id: "cus_123",
          profile: { name: "XYZ Customer" },
          updated_at: "2026-09-18T10:00:00.000Z",
          private_notes: "This must not be copied into Rearvy memory.",
        },
        { id: "cus_123", profile: { name: "duplicate" } },
        { id: "cus_456", profile: { name: "Another Customer" } },
      ],
    },
  });

  assert.deepEqual(references.map((reference) => reference.externalId), ["cus_123", "cus_456"]);
  assert.equal(references[0]?.label, "XYZ Customer");
  assert.equal(references[0]?.recordUpdatedAt, "2026-09-18T10:00:00.000Z");
  assert.equal(references[0]?.sourceOfTruth, true);
  assert.equal("private_notes" in references[0]!, false);
});

test("does not create a source pointer without an external identifier", () => {
  const references = extractConnectorDataReferences({
    manifest,
    capability,
    installationId: "install-1",
    output: { customers: [{ profile: { name: "Missing ID" } }] },
  });
  assert.deepEqual(references, []);
});

// The shape the Firestore gRPC client throws before a composite index exists.
function missingIndexError() {
  return Object.assign(
    new Error(
      "9 FAILED_PRECONDITION: The query requires an index. You can create it here: https://console.firebase.google.com/..."
    ),
    { code: 9 }
  );
}

test("uses the indexed query when its index exists", async () => {
  let fellBack = false;
  const result = await queryWithIndexFallback(
    async () => "indexed",
    async () => "fallback",
    () => {
      fellBack = true;
    }
  );
  assert.equal(result, "indexed");
  assert.equal(fellBack, false);
});

test("falls back to the unindexed query while the index is not deployed", async () => {
  let fellBack = false;
  const result = await queryWithIndexFallback(
    async () => {
      throw missingIndexError();
    },
    async () => "fallback",
    () => {
      fellBack = true;
    }
  );
  assert.equal(result, "fallback");
  assert.equal(fellBack, true);
});

test("does not mask other query failures behind the fallback", async () => {
  let fallbackRan = false;
  await assert.rejects(
    queryWithIndexFallback(
      async () => {
        throw Object.assign(new Error("7 PERMISSION_DENIED: Missing or insufficient permissions."), {
          code: 7,
        });
      },
      async () => {
        fallbackRan = true;
        return "fallback";
      }
    ),
    /PERMISSION_DENIED/
  );
  assert.equal(fallbackRan, false);
});
