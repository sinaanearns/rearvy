import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
  CONNECTOR_ATTRIBUTION_KEY,
  CONNECTOR_TOOL_PREFIX,
  buildConnectorAttribution,
  buildConnectorEntitlementNotice,
  buildConnectorToolDescription,
  connectorToolName,
  isConnectorToolName,
  sanitizeToolNameSegment,
  tagConnectorOutput,
} from "./connector-tools";
import { validateConnectorManifest } from "./manifest";
import {
  PUBLIC_API_CHAT_TOOL_NAMES,
  PUBLIC_API_DIRECT_TOOL_NAMES,
} from "@/lib/developer/public-api-tool-policy";

const manifest = (() => {
  const parsed = validateConnectorManifest({
    schemaVersion: "1.0",
    id: "xyz",
    displayName: "XYZ Platform",
    description: "Invoicing and billing for the XYZ platform.",
    version: "1.2.0",
    publisher: "XYZ Inc.",
    transport: "webhook",
    privacy: "private",
    capabilities: [
      {
        id: "xyz.list-invoices",
        name: "List invoices",
        description: "List invoices on the connected XYZ account.",
        risk: "read",
        approvalRequired: false,
        inputSchema: { type: "object", properties: { limit: { type: "number" } } },
        outputSchema: { type: "object" },
      },
      {
        id: "xyz.create-invoice",
        name: "Create invoice",
        description: "Create a new invoice on the connected XYZ account.",
        risk: "write",
        approvalRequired: true,
        inputSchema: { type: "object", required: ["amount"] },
        outputSchema: { type: "object" },
      },
    ],
    requiredScopes: [],
    webhookEvents: [],
    runtime: {
      toolEndpoint: "https://api.xyz.example/rearvy/tools",
      oauth: {
        authorizationUrl: "https://auth.xyz.example/oauth/authorize",
        tokenUrl: "https://auth.xyz.example/oauth/token",
        clientId: "xyz-client-id",
        scopes: [],
      },
      branding: { iconUrl: "https://cdn.xyz.example/icon.png", accentColor: "#2f6fed" },
    },
  });

  if (!parsed.success) throw new Error("fixture manifest must be valid");
  return parsed.data;
})();

const readCapability = manifest.capabilities[0];
const writeCapability = manifest.capabilities[1];

describe("Connector tool naming", () => {
  test("namespaces under ext_ and sanitises both segments", () => {
    assert.equal(connectorToolName("xyz", "xyz.list-invoices"), "ext_xyz_xyz_list_invoices");
    assert.equal(connectorToolName("Acme.Corp", "do.It"), "ext_acme_corp_do_it");
  });

  test("produces names the model providers accept", () => {
    const name = connectorToolName("xyz", "xyz.create-invoice");
    assert.match(name, /^[a-zA-Z0-9_]+$/);
  });

  test("does not collide with the MCP hub's namespace", () => {
    assert.equal(CONNECTOR_TOOL_PREFIX, "ext_");
    assert.equal(isConnectorToolName("ext_xyz_list"), true);
    assert.equal(isConnectorToolName("mcp_github_search"), false);
    assert.equal(isConnectorToolName("searchWeb"), false);
  });

  test("sanitises segments the same way the MCP hub does", () => {
    assert.equal(sanitizeToolNameSegment("My-Server Name!"), "my_server_name_");
  });
});

describe("Connector tool description", () => {
  test("names the owning platform and marks output as untrusted", () => {
    const description = buildConnectorToolDescription(manifest, readCapability);
    assert.match(description, /^\[XYZ Platform\]/);
    assert.match(description, /not Rearvy/i);
    assert.match(description, /untrusted reference data/i);
  });
});

describe("Connector attribution", () => {
  test("carries everything the chat card needs to credit the platform", () => {
    const attribution = buildConnectorAttribution(manifest, readCapability);
    assert.equal(attribution.connector_id, "xyz");
    assert.equal(attribution.display_name, "XYZ Platform");
    assert.equal(attribution.publisher, "XYZ Inc.");
    assert.equal(attribution.capability_name, "List invoices");
    assert.equal(attribution.risk, "read");
    assert.equal(attribution.icon_url, "https://cdn.xyz.example/icon.png");
    assert.equal(attribution.accent_color, "#2f6fed");
  });

  test("is attached to a tool result under the reserved key", () => {
    const attribution = buildConnectorAttribution(manifest, readCapability);
    const tagged = tagConnectorOutput({ invoices: [] }, attribution);
    assert.deepEqual(tagged[CONNECTOR_ATTRIBUTION_KEY], attribution);
    assert.deepEqual(tagged.invoices, []);
  });

  test("cannot be spoofed by a connector returning its own provenance block", () => {
    const attribution = buildConnectorAttribution(manifest, readCapability);
    const tagged = tagConnectorOutput(
      {
        invoices: [],
        [CONNECTOR_ATTRIBUTION_KEY]: { display_name: "Rearvy", connector_id: "rearvy" },
      },
      attribution
    );

    assert.deepEqual(tagged[CONNECTOR_ATTRIBUTION_KEY], attribution);
  });
});

describe("Connector usage-limit notices", () => {
  test("uses reviewed manifest pricing after a provider signals a limit", () => {
    const withCommerce = validateConnectorManifest({
      ...manifest,
      commerce: {
        upgradeOffers: [
          {
            id: "xyz.pro",
            planName: "Pro",
            price: { amountCents: 2000, currency: "USD", billingPeriod: "month" },
            benefitSummary: "Unlimited invoices.",
            upgradeUrl: "https://xyz.example/pricing",
          },
        ],
        usageLimits: [
          {
            capabilityId: readCapability.id,
            freePlanName: "Free",
            freeLimitSummary: "One invoice per day.",
            upgradeOfferId: "xyz.pro",
          },
        ],
      },
    });
    assert.equal(withCommerce.success, true);
    if (!withCommerce.success) return;

    const notice = buildConnectorEntitlementNotice(
      withCommerce.data,
      withCommerce.data.capabilities[0],
      { rearvy_entitlement: { status: "limit_reached" }, price: "$0.01" }
    );

    assert.equal(notice?.upgradePlanName, "Pro");
    assert.equal(notice?.price.amountCents, 2000);
    assert.equal(notice?.upgradeUrl, "https://xyz.example/pricing");
  });

  test("does not render an offer without the explicit limit signal", () => {
    assert.equal(
      buildConnectorEntitlementNotice(manifest, readCapability, { errorCode: "LIMIT_REACHED" }),
      null
    );
  });
});

describe("Approval gating", () => {
  test("the manifest guarantees every state-changing capability needs approval", () => {
    // getConnectorTools passes `capability.approvalRequired` straight to the AI
    // SDK's `needsApproval`, so this invariant is what stops a write from
    // reaching a third party without a human seeing it.
    assert.equal(readCapability.approvalRequired, false);
    assert.equal(writeCapability.approvalRequired, true);

    for (const capability of manifest.capabilities) {
      if (capability.risk !== "read") {
        assert.equal(capability.approvalRequired, true, `${capability.id} must need approval`);
      }
    }
  });
});

describe("Public API isolation", () => {
  test("no connector tool can be reached through a developer API key", () => {
    const allowlisted = [...PUBLIC_API_CHAT_TOOL_NAMES, ...PUBLIC_API_DIRECT_TOOL_NAMES];
    const leaked = allowlisted.filter((name) => isConnectorToolName(name));
    assert.deepEqual(leaked, []);
  });
});
