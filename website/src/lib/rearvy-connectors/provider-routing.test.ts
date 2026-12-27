import assert from "node:assert/strict";
import test, { describe } from "node:test";
import type { ConnectorProviderCandidate } from "./provider-routing";
import {
  inferConnectorBusinessCapability,
  resolveBestConnectorProvider,
  scoreConnectorProvider,
} from "./provider-routing";

function candidate(overrides: Partial<ConnectorProviderCandidate> = {}): ConnectorProviderCandidate {
  return {
    installationId: "install-crm",
    connectorId: "myaicrm",
    connectorVersion: "1.0.0",
    displayName: "MyAICrm",
    externalAccountLabel: "Primary customer database",
    capability: {
      id: "myaicrm.find-customer",
      name: "Find customer",
      description: "Find a current customer by name or email.",
      risk: "read",
      approvalRequired: false,
      inputSchema: { type: "object" },
      outputSchema: { type: "object" },
      businessCapabilities: ["crm"],
    },
    ...overrides,
  };
}

describe("connector provider routing", () => {
  test("rejects an app that does not explicitly provide the required domain", () => {
    const result = scoreConnectorProvider(
      candidate({
        capability: {
          ...candidate().capability,
          businessCapabilities: ["email"],
        },
      }),
      { requiredCapability: "crm", taskText: "find a customer" }
    );
    assert.equal(result.score, 0);
  });

  test("prefers the user's named CRM over another CRM provider", () => {
    const selected = resolveBestConnectorProvider(
      [
        candidate(),
        candidate({
          installationId: "install-hubspot",
          connectorId: "hubspot",
          displayName: "HubSpot",
          externalAccountLabel: "Legacy CRM",
          capability: {
            ...candidate().capability,
            id: "hubspot.find-contact",
          },
        }),
      ],
      {
        requiredCapability: "crm",
        taskText: "find the customer in MyAICrm",
        preferredConnectorId: "myaicrm",
      }
    );

    assert.equal(selected.selectedProvider?.candidate.connectorId, "myaicrm");
    assert.equal(selected.fallbacks[0]?.candidate.connectorId, "hubspot");
    assert.match(selected.selectedProvider?.reasons.join(" ") ?? "", /preferred/i);
  });

  test("infers an unambiguous CRM task without guessing between equal domains", () => {
    assert.equal(inferConnectorBusinessCapability("look up the customer contact"), "crm");
    assert.equal(inferConnectorBusinessCapability("do something for the business"), null);
  });
});
