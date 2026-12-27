import type { WorkMissionRiskClass } from "@/lib/firebase/schema";
import { getNativeMissionToolRisk } from "@/lib/work/mission-policy";

/**
 * One answer to "how risky is this native tool?" for every path that runs it:
 * Work missions, the execution brain, and chat (including Maria's voice
 * requests, which reach tools through chat).
 *
 * The mission table in `work/mission-policy.ts` stays the source of truth for
 * tools missions and automations may use, because a class there also grants
 * access. Tools that are deliberately chat-only are classified here instead,
 * so they are never silently usable by an unattended mission, yet still carry
 * an honest risk class and approval rule.
 *
 * `tool-risk.test.ts` fails when a registered tool is in neither table, so a
 * new tool has to be classified before it ships.
 */
export type ChatOnlyToolRisk = {
  risk: WorkMissionRiskClass;
  reason: string;
};

export const CHAT_ONLY_TOOL_RISKS: Readonly<Record<string, ChatOnlyToolRisk>> = {
  // Owner-conversation tools: they act on the owner's own workspace, with the
  // owner present, and must not run unattended.
  forgetMemories: { risk: "destructive", reason: "Permanently removes the owner's memories." },
  saveChatAsAgent: { risk: "write", reason: "Creates a worker from this conversation." },
  proposeSlaveAssignment: { risk: "draft", reason: "Only proposes an assignment for the owner to confirm." },
  assignToSlaves: { risk: "write", reason: "Hands work to the owner's workers." },
  prepareSlaveChange: { risk: "draft", reason: "Prepares a worker change for the owner to confirm." },
  searchRoster: { risk: "read", reason: "Searches the hiring roster; hires nobody." },
  hireFromRoster: { risk: "write", reason: "Adds a worker to the owner's team, only after the owner approves." },
  readChannel: { risk: "read", reason: "Reads a connected channel's messages." },
  getChannelStatus: { risk: "read", reason: "Reads channel connection status." },
  findLocalFiles: { risk: "read", reason: "Searches file names in the owner's own folders; desktop only." },
  lookAtScreen: { risk: "read", reason: "Asks the desktop dock for one screenshot, only when the owner has allowed screen context." },
  setPhoneNumber: { risk: "write", reason: "Saves a person's own phone number, only after they approve the exact number." },
  // Several accounts of one platform.
  listConnectedAccounts: { risk: "read", reason: "Lists the owner's connected accounts per platform." },
  useConnectedAccount: { risk: "read", reason: "Chooses which of the owner's accounts later reads use in this reply; changes nothing." },
  // Media and reminders.
  clipVideo: { risk: "draft", reason: "Starts a private clip job for the owner to review." },
  getClipJobStatus: { risk: "read", reason: "Reads a clip job's progress." },
  listClipLibrary: { risk: "read", reason: "Lists the owner's clips." },
  setReminder: { risk: "write", reason: "Schedules a spoken reminder for the owner." },
  listReminders: { risk: "read", reason: "Lists the owner's reminders." },
  cancelReminder: { risk: "write", reason: "Cancels one of the owner's reminders." },
  scheduleMonitor: { risk: "write", reason: "Creates a recurring monitor that runs on its own." },
  // Meta tools that can reach many other tools; they apply their own gates,
  // but the strictest class keeps them from being treated as casual.
  executiveRun: { risk: "admin", reason: "Plans and runs multi-step work across many tools." },
  executionRun: { risk: "admin", reason: "Runs the execution brain across many tools." },
  // Automations.
  automationCatalog: { risk: "read", reason: "Lists available automation building blocks." },
  scheduleTask: { risk: "write", reason: "Creates a recurring task an AI worker runs on its own." },
  connectMcpServer: { risk: "write", reason: "Connects an MCP server whose tools Rearvy and automations can use." },
  getAutomation: { risk: "read", reason: "Reads an automation." },
  automationRuns: { risk: "read", reason: "Reads an automation's run history." },
  saveAutomation: { risk: "write", reason: "Creates an automation that can run unattended." },
  editAutomation: { risk: "write", reason: "Changes an automation that can run unattended." },
  importAutomation: { risk: "write", reason: "Imports an automation from outside." },
  testAutomation: { risk: "write", reason: "Runs an automation, which may act on connected services." },
  runAutomation: { risk: "write", reason: "Runs an automation, which may act on connected services." },
  manageAutomation: { risk: "write", reason: "Activates, pauses or archives an automation, or rotates its webhook." },
  automationStorage: { risk: "credential", reason: "Stores automation secrets and can delete stored rows." },
};

/** Risk classes whose actions always need the owner's approval. */
export const APPROVAL_REQUIRED_RISKS: ReadonlySet<WorkMissionRiskClass> = new Set([
  "publish",
  "financial",
  "destructive",
  "credential",
  "admin",
]);

/** Risk of a native tool by name, or null when it is classified nowhere. */
export function getToolRisk(toolName: string): WorkMissionRiskClass | null {
  return (
    getNativeMissionToolRisk(toolName) ??
    CHAT_ONLY_TOOL_RISKS[toolName]?.risk ??
    null
  );
}

/**
 * True when the tool publishes, spends, deletes, touches credentials or
 * administers something. An unclassified tool is treated as needing approval,
 * so an unknown tool can never be the casual path.
 */
export function toolRequiresApproval(toolName: string): boolean {
  const risk = getToolRisk(toolName);
  return risk === null || APPROVAL_REQUIRED_RISKS.has(risk);
}

/**
 * Externally visible creates and edits, and standing jobs, classed "write" for missions
 * but still must not happen in chat without the owner pressing approve.
 */
const EXTERNAL_WRITE_TOOLS: ReadonlySet<string> = new Set([
  "createNotionPage",
  "updateNotionPage",
  "createGoogleDriveFile",
  "uploadCloudFile",
  // Creates a recurring job that keeps running after the conversation ends.
  "scheduleMonitor",
]);

/**
 * Tools that run their own approval flow, or are meta tools that gate the
 * steps they run. Adding a second prompt would only duplicate it.
 */
const SELF_GATED_TOOLS: ReadonlySet<string> = new Set([
  "executiveRun",
  "executionRun",
  "runTerminalCommand",
  "writeFile",
  "appendFile",
]);

/**
 * True when a chat or voice call to this tool must pause for the owner's
 * approval even if the tool itself did not ask for one.
 */
export function chatToolNeedsApprovalGate(toolName: string): boolean {
  if (SELF_GATED_TOOLS.has(toolName)) return false;
  if (EXTERNAL_WRITE_TOOLS.has(toolName)) return true;
  const risk = getToolRisk(toolName);
  return risk !== null && APPROVAL_REQUIRED_RISKS.has(risk);
}

/**
 * Adds the approval pause to every native tool that needs one and does not
 * already declare its own rule (a tool's own `needsApproval`, including a
 * conditional one, always wins).
 */
export function applyChatApprovalPolicy<T extends Record<string, unknown>>(tools: T): T {
  const gated: Record<string, unknown> = {};
  for (const [name, tool] of Object.entries(tools)) {
    gated[name] =
      tool &&
      typeof tool === "object" &&
      !("needsApproval" in tool) &&
      chatToolNeedsApprovalGate(name)
        ? { ...tool, needsApproval: true }
        : tool;
  }
  return gated as T;
}
