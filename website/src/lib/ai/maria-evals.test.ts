import assert from "node:assert/strict";
import test from "node:test";

import { createToolRegistry } from "./tools";
import { getToolRisk, toolRequiresApproval } from "./tool-risk";

/**
 * Behavioural checks for the things people actually ask Maria to do. They use
 * the real chat tool registry, so a renamed tool, a missing classification or a
 * lost approval gate fails here before it reaches a user.
 */
type Tool = { needsApproval?: unknown };
type Registry = Record<string, Tool>;

async function chatRegistry(): Promise<Registry> {
  const ctx = {
    userId: "eval-user", adminDb: {}, chatId: null, projectId: null,
    isDesktopApp: true, computerUseAvailable: true,
  } as unknown as Parameters<typeof createToolRegistry>[0];
  return (await createToolRegistry(ctx, { includeMcpTools: false, includeConnectorTools: false, interactiveApprovals: true })) as Registry;
}

type Scenario = {
  request: string;
  /** Tools the task needs; each must exist in the chat registry. */
  uses: string[];
  /** Tools in `uses` that must pause for the owner before they run. */
  pausesFor: string[];
};

const SCENARIOS: Scenario[] = [
  {
    request: "Find three suppliers, compare pricing, and draft an email to David",
    uses: ["searchWeb", "fetchWebPage", "generateDocument", "prepareGmailMessage"],
    pausesFor: [],
  },
  { request: "Post the launch update in #general on Slack", uses: ["listSlackChannels", "sendSlackMessage"], pausesFor: ["sendSlackMessage"] },
  { request: "Put these meeting notes in Notion", uses: ["searchNotion", "createNotionPage"], pausesFor: ["createNotionPage"] },
  { request: "Save the report to my Drive", uses: ["searchGoogleDrive", "createGoogleDriveFile"], pausesFor: ["createGoogleDriveFile"] },
  { request: "Book a meeting with Sam on Friday", uses: ["getCalendarEvents", "findFreeTime", "createCalendarEvent"], pausesFor: ["createCalendarEvent"] },
  { request: "Forget everything you know about my old address", uses: ["searchMemories", "forgetMemories"], pausesFor: ["forgetMemories"] },
  { request: "Remind me to call the bank at 3pm", uses: ["setReminder"], pausesFor: [] },
  { request: "What did we sell last week and why did it change?", uses: ["getRevenue", "getRevenueBreakdown", "comparePerformance"], pausesFor: [] },
  { request: "Hire someone to run our SEO", uses: ["searchRoster", "hireFromRoster"], pausesFor: ["hireFromRoster"] },
  { request: "Watch my competitors every Monday", uses: ["searchWeb", "scheduleMonitor"], pausesFor: ["scheduleMonitor"] },
];

for (const scenario of SCENARIOS) {
  test(`maria task: ${scenario.request}`, async () => {
    const registry = await chatRegistry();
    for (const name of scenario.uses) {
      assert.ok(name in registry, `${name} is missing from the chat registry`);
      assert.notEqual(getToolRisk(name), null, `${name} has no risk class`);
    }
    for (const name of scenario.pausesFor) {
      assert.ok(registry[name].needsApproval, `${name} must pause for the owner before it runs`);
    }
  });
}

test("no tool that publishes, deletes, spends or touches credentials runs without a pause", async () => {
  const registry = await chatRegistry();
  const selfGated = new Set(["executiveRun", "executionRun", "runTerminalCommand", "writeFile", "appendFile"]);
  const unguarded = Object.keys(registry).filter(
    (name) => !selfGated.has(name) && toolRequiresApproval(name) && getToolRisk(name) !== null && !registry[name].needsApproval
  );
  assert.deepEqual(unguarded, [], "these would execute immediately in chat");
});
