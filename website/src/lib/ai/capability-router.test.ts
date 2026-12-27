import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
  buildCapabilityRoutingContext,
  inferRequiredCapabilities,
  resolveCapabilityTools,
} from "./capability-router";

describe("universal capability router", () => {
  test("finds every capability needed by a composed request", () => {
    const required = inferRequiredCapabilities(
      "Find the customer in my CRM and draft an email to them"
    );

    assert.deepEqual(
      required.slice(0, 2).map((entry) => entry.capability).sort(),
      ["crm", "email"]
    );
  });

  test("recognises website promotion as an app-discovery task", () => {
    const required = inferRequiredCapabilities(
      "I want a website and want to start promoting it online on Instagram and YouTube"
    );

    assert.ok(required.some((entry) => entry.capability === "development"));
    assert.ok(required.some((entry) => entry.capability === "social_media"));
  });

  test("chooses explicit connector semantics over incidental description words", () => {
    const decision = resolveCapabilityTools({
      taskText: "Find the customer in MyAICrm",
      candidates: [
        {
          name: "searchWeb",
          description: "Search the web for customer information",
          source: "browser",
        },
        {
          name: "ext_myaicrm_find_customer",
          description: "Find a customer in the connected CRM",
          source: "connector",
          providerId: "myaicrm",
          capabilities: ["crm"],
        },
      ],
    });

    assert.equal(
      decision.selections.find((selection) => selection.capability.capability === "crm")
        ?.selectedTool?.candidate.name,
      "ext_myaicrm_find_customer"
    );
  });

  test("keeps a fallback when more than one provider can satisfy a capability", () => {
    const decision = resolveCapabilityTools({
      taskText: "check my calendar availability",
      candidates: [
        {
          name: "getCalendarEvents",
          description: "Read calendar events and availability",
          capabilities: ["calendar"],
        },
        {
          name: "ext_google_calendar_find_availability",
          description: "Find availability in Google Calendar",
          providerId: "google_calendar",
          source: "connector",
          capabilities: ["calendar"],
        },
      ],
      preferredProviderIds: ["google_calendar"],
    });

    const calendarSelection = decision.selections.find(
      (selection) => selection.capability.capability === "calendar"
    );
    assert.equal(calendarSelection?.selectedTool?.candidate.providerId, "google_calendar");
    assert.equal(calendarSelection?.fallbacks[0]?.candidate.name, "getCalendarEvents");
  });

  test("does not recommend unavailable tools", () => {
    const decision = resolveCapabilityTools({
      taskText: "search the web for current pricing",
      candidates: [
        {
          name: "searchWeb",
          description: "Search public web sources",
          capabilities: ["search"],
          isAvailable: false,
        },
      ],
    });

    assert.equal(
      decision.selections.find((selection) => selection.capability.capability === "search")
        ?.selectedTool,
      null
    );
  });

  test("renders a safe routing context for the model", () => {
    const context = buildCapabilityRoutingContext(
      "Find a customer and draft an email",
      {
        ext_myaicrm_find_customer: {
          description: "External CRM customer lookup",
        },
        prepareGmailMessage: {
          description: "Prepare a Gmail message for review",
        },
      }
    );

    assert.match(context, /Required capabilities:/);
    assert.match(context, /ext_myaicrm_find_customer/);
    assert.match(context, /prepareGmailMessage/);
    assert.doesNotMatch(context, /External CRM customer lookup/);
  });

  test("a multi-word domain keyword needs every word, not one generic word", () => {
    const capabilitiesFor = (task: string) =>
      inferRequiredCapabilities(task).map((entry) => entry.capability);

    // Each of these used to infer a capability from a single shared word
    // ("real", "send", "request", "cloud", "web").
    assert.ok(!capabilitiesFor("what is the real price of gold today").includes("real_estate"));
    assert.ok(!capabilitiesFor("send me a summary of today's news").includes("email"));
    assert.ok(
      !capabilitiesFor("I have a request: summarize the news on AI").includes("development")
    );
    assert.ok(!capabilitiesFor("analyze the cloud market").includes("storage"));
    const webLookup = capabilitiesFor("look up the weather on the web");
    assert.ok(!webLookup.includes("development"));
    assert.ok(!webLookup.includes("browser_automation"));

    // The full phrases still match.
    assert.ok(capabilitiesFor("find a family home through real estate listings").includes("real_estate"));
    assert.ok(capabilitiesFor("open a pull request for this fix").includes("development"));
    assert.ok(capabilitiesFor("build a landing page for the launch").includes("development"));
  });
});
