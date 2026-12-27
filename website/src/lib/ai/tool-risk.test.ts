import assert from "node:assert/strict";
import test from "node:test";

import { getNativeMissionToolRisk } from "@/lib/work/mission-policy";
import { createToolRegistry } from "./tools";
import {
  CHAT_ONLY_TOOL_RISKS,
  getToolRisk,
  toolRequiresApproval,
} from "./tool-risk";

async function registeredNativeToolNames() {
  const ctx = {
    userId: "coverage-probe",
    adminDb: {},
    chatId: null,
    projectId: null,
    isDesktopApp: true,
    computerUseAvailable: true,
  } as unknown as Parameters<typeof createToolRegistry>[0];
  const registry = await createToolRegistry(ctx, {
    includeMcpTools: false,
    includeConnectorTools: false,
    includeMissionOnlyTools: true,
  });
  return Object.keys(registry);
}

test("every native tool has a risk class, so none ships unclassified", async () => {
  const names = await registeredNativeToolNames();
  assert.ok(names.length > 100, "the registry was actually built");
  const unclassified = names.filter((name) => getToolRisk(name) === null);
  assert.deepEqual(
    unclassified,
    [],
    "classify these in work/mission-policy.ts (missions may use them) or ai/tool-risk.ts (chat only)"
  );
});

test("chat-only tools are never also in the mission table", () => {
  for (const name of Object.keys(CHAT_ONLY_TOOL_RISKS)) {
    assert.equal(
      getNativeMissionToolRisk(name),
      null,
      `${name} must not be in both tables; the mission table grants access`
    );
  }
});

test("chat-only entries all name a real, registered tool", async () => {
  const names = new Set(await registeredNativeToolNames());
  for (const name of Object.keys(CHAT_ONLY_TOOL_RISKS)) {
    assert.ok(names.has(name), `${name} is not a registered tool; remove the stale entry`);
  }
});

test("publishing, deleting, credential and admin tools require approval; reads do not", () => {
  for (const name of [
    "sendSlackMessage",
    "sendGmailMessage",
    "runTerminalCommand",
    "forgetMemories",
    "automationStorage",
    "executionRun",
  ]) {
    assert.equal(toolRequiresApproval(name), true, name);
  }
  for (const name of ["searchWeb", "getCalendarEvents", "listReminders", "prepareGmailMessage"]) {
    assert.equal(toolRequiresApproval(name), false, name);
  }
  assert.equal(toolRequiresApproval("someUnknownTool"), true);
});

test("chat gets an approval pause on external writes, but a tool's own rule always wins", async () => {
  const { applyChatApprovalPolicy } = await import("./tool-risk");
  const out = applyChatApprovalPolicy({
    sendSlackMessage: { description: "x" },
    createNotionPage: { description: "x" },
    searchWeb: { description: "x" },
    createCalendarEvent: { description: "x", needsApproval: false },
    automationStorage: { description: "x", needsApproval: async () => false },
    runTerminalCommand: { description: "x" },
  }) as Record<string, { needsApproval?: unknown }>;
  assert.equal(out.sendSlackMessage.needsApproval, true);
  assert.equal(out.createNotionPage.needsApproval, true);
  assert.equal(out.searchWeb.needsApproval, undefined);
  assert.equal(out.createCalendarEvent.needsApproval, false);
  assert.equal(typeof out.automationStorage.needsApproval, "function");
  assert.equal(out.runTerminalCommand.needsApproval, undefined);
});

test("the live chat registry pauses Slack and Notion writes but mission registries do not", async () => {
  const ctx = {
    userId: "coverage-probe", adminDb: {}, chatId: null, projectId: null,
    isDesktopApp: true, computerUseAvailable: true,
  } as unknown as Parameters<typeof createToolRegistry>[0];
  const base = { includeMcpTools: false, includeConnectorTools: false, interactiveApprovals: true };
  const chat = (await createToolRegistry(ctx, base)) as Record<string, { needsApproval?: unknown }>;
  assert.equal(chat.sendSlackMessage.needsApproval, true);
  assert.equal(chat.createGoogleDriveFile.needsApproval, true);
  const worker = (await createToolRegistry(ctx, { includeMcpTools: false, includeConnectorTools: false })) as Record<string, { needsApproval?: unknown }>;
  assert.equal(worker.sendSlackMessage.needsApproval, undefined, "non-interactive callers get no unanswerable prompt");
  const mission = (await createToolRegistry(ctx, { ...base, includeMissionOnlyTools: true })) as Record<string, { needsApproval?: unknown }>;
  assert.equal(mission.sendSlackMessage.needsApproval, undefined);
});
