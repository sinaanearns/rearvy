import { getNativeMissionToolRisk } from "@/lib/work/mission-policy";
import type { FlowRisk } from "./types";

/**
 * Which Rearvy tools an automation may call, and how risky each one is.
 *
 * Automations run without anyone watching, so the rule is an allowlist:
 * a native tool is usable only if the mission risk table classifies it, and
 * only the harmless classes map through. Interactive tools, anything that
 * drives the user's desktop or browser, and the automation tools themselves
 * are refused outright, so an automation can never edit or launch other
 * automations through the back door.
 */

export const DENIED_TOOLS: ReadonlySet<string> = new Set([
  // Need a person in the loop or a live desktop.
  "askUser",
  "requestBrowserConnection",
  "runBrowserTask",
  "controlBrowserSession",
  "stopBrowserSession",
  "firecrawlInteract",
  "runComputerTask",
  "executeWorkflow",
  "planWorkflow",
  "listWorkflowTemplates",
  "getWorkflowStatus",
  // Local files and shells.
  "runTerminalCommand",
  "writeFile",
  "appendFile",
  "listDirectory",
  "readFile",
  // Chat and slave missions only: these need the owner's own figures, which an unattended run cannot ask for.
  "scanBusinessRisks",
  "calculateRunway",
  // Changes who the assistant believes it is working for.
  "updateProfile",
  "saveChatAsAgent",
  // Metered or open-ended.
  "recreateYouTubeVideoFrameByFrame",
  "computerRun",
  "computerWriteFile",
  "computerReadFile",
  "computerListFiles",
  "computerStatus",
]);

const MAPPED: Record<string, FlowRisk> = {
  read: "read",
  draft: "draft",
  write: "write",
  publish: "publish",
};

/** Risk of a native tool by name, or null when it is not an automation tool. */
export function classifyNativeTool(name: string): FlowRisk | null {
  if (DENIED_TOOLS.has(name)) return "blocked";
  // The Windows computer can sign in and send as well as look, so an unattended automation reaches it only behind an approval step.
  if (name === "windowsComputer") return "publish";
  const risk = getNativeMissionToolRisk(name);
  if (!risk) return null;
  return MAPPED[risk] ?? "blocked";
}

export const CONNECTOR_TOOL_PREFIX = "ext_";

/**
 * Connector tools declare their own safety: a capability that changes state on
 * the far side asks for approval before it runs. That declaration decides here
 * too: such a tool is publish-class and must sit behind an approval node.
 */
export function classifyConnectorTool(name: string, needsApproval: unknown): FlowRisk | null {
  if (!name.startsWith(CONNECTOR_TOOL_PREFIX)) return null;
  return needsApproval ? "publish" : "read";
}

export function describeRisk(risk: FlowRisk): string {
  switch (risk) {
    case "read": return "reads data only";
    case "draft": return "prepares a private draft";
    case "write": return "changes something in your accounts or Rearvy";
    case "publish": return "sends or publishes outside Rearvy (needs an approval step)";
    default: return "not allowed in automations";
  }
}
