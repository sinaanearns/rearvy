import assert from "node:assert/strict";
import test from "node:test";

import { parseConnectedWorkspaceApps } from "./connected-apps";

test("parses connected integrations and websites without exposing connector secrets", () => {
  const apps = parseConnectedWorkspaceApps({
    integrations: [
      {
        id: "github-doc",
        provider: "github",
        accountName: "sinaan/rearvy2.0",
        status: "active",
        accessToken: "must-not-be-rendered",
      },
    ],
    websites: [
      {
        id: "site-doc",
        name: "Marketing site",
        domain: "example.com",
        isActive: true,
        trackingSecret: "must-not-be-rendered",
      },
    ],
  });

  assert.deepEqual(apps, [
    {
      id: "integration:github-doc",
      sourceId: "github-doc",
      kind: "integration",
      name: "GitHub",
      detail: "sinaan/rearvy2.0",
      provider: "github",
      status: "active",
      lastSyncedAt: null,
    },
    {
      id: "website:site-doc",
      sourceId: "site-doc",
      kind: "website",
      name: "Marketing site",
      detail: "example.com",
      domain: "example.com",
      status: "active",
      lastSyncedAt: null,
    },
  ]);
});

test("puts attention-required connections after active connections", () => {
  const apps = parseConnectedWorkspaceApps({
    integrations: [
      { id: "expired", provider: "gmail", status: "expired" },
      { id: "active", provider: "youtube", status: "active" },
    ],
  });

  assert.deepEqual(
    apps.map((app) => [app.name, app.status]),
    [
      ["YouTube", "active"],
      ["Gmail", "attention"],
    ]
  );
});
