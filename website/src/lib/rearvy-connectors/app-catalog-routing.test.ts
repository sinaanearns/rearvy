import assert from "node:assert/strict";
import test from "node:test";

import {
  buildApprovedAppRoutingContext,
  recommendApprovedApps,
} from "./app-catalog-routing";
import type { ApprovedAppCatalogEntry } from "./approved-apps";

const apps: ApprovedAppCatalogEntry[] = [
  {
    id: "video-tool__clipper__1_0_0",
    connector_id: "clipper",
    connector_version: "1.0.0",
    lifecycle_status: "published",
    reviewed_at: "2026-09-20T00:00:00.000Z",
    manifest: {
      schemaVersion: "1.0",
      id: "clipper",
      displayName: "Clipper",
      description: "Video editing tools.",
      version: "1.0.0",
      publisher: "Video Tool Inc.",
      transport: "webhook",
      privacy: "private",
      capabilities: [
        {
          id: "clipper.edit",
          name: "Edit clips",
          description: "Edit short videos.",
          risk: "write",
          approvalRequired: true,
          inputSchema: { type: "object" },
          outputSchema: { type: "object" },
          businessCapabilities: ["video_editing"],
        },
      ],
      requiredScopes: [],
      webhookEvents: [],
      runtime: {
        toolEndpoint: "https://clipper.example/tools",
        oauth: {
          authorizationUrl: "https://clipper.example/authorize",
          tokenUrl: "https://clipper.example/token",
          clientId: "clipper",
          scopes: [],
        },
        branding: {},
      },
    },
  },
  {
    id: "social-tool__publisher__1_0_0",
    connector_id: "publisher",
    connector_version: "1.0.0",
    lifecycle_status: "published",
    reviewed_at: "2026-09-20T00:00:00.000Z",
    manifest: {
      schemaVersion: "1.0",
      id: "publisher",
      displayName: "Social Publisher",
      description: "Social media publishing tools.",
      version: "1.0.0",
      publisher: "Social Tool Inc.",
      transport: "webhook",
      privacy: "private",
      capabilities: [
        {
          id: "publisher.post",
          name: "Publish post",
          description: "Publish a post.",
          risk: "publish",
          approvalRequired: true,
          inputSchema: { type: "object" },
          outputSchema: { type: "object" },
          businessCapabilities: ["social_media"],
        },
      ],
      requiredScopes: [],
      webhookEvents: [],
      runtime: {
        toolEndpoint: "https://publisher.example/tools",
        oauth: {
          authorizationUrl: "https://publisher.example/authorize",
          tokenUrl: "https://publisher.example/token",
          clientId: "publisher",
          scopes: [],
        },
        branding: {},
      },
    },
  },
];

test("recommends an approved video and social app for a campaign request", () => {
  const recommendations = recommendApprovedApps(
    "Edit a video and publish it on Instagram",
    apps
  );

  assert.deepEqual(
    recommendations.map((entry) => entry.app.manifest.displayName).sort(),
    ["Clipper", "Social Publisher"]
  );
});

test("chat routing context exposes only approved app identity and capabilities", () => {
  const context = buildApprovedAppRoutingContext("Edit a video for Instagram", apps);

  assert.match(context, /\[Rearvy Approved Apps\]/);
  assert.match(context, /Clipper: video_editing/);
  assert.match(context, /Social Publisher: social_media/);
  assert.match(context, /\/apps\?app=video-tool__clipper__1_0_0/);
  assert.doesNotMatch(context, /Video editing tools\./);
});
