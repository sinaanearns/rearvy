import { OSINT_TOOL_NAMES } from "@/lib/ai/tools/osint-names";
import { createHash } from "node:crypto";
import { z } from "zod";

import type {
  WorkMission,
  WorkMissionRiskClass,
} from "@/lib/firebase/schema";
import { evaluateBoundaries, extractActionFacts } from "./boundaries/boundary-match";
import type { BoundaryRule } from "./boundaries/boundary-rules";
import { describeSentinelFindings, reviewActionWithSentinel } from "./sentinel/sentinel";
import { isContinuousMission } from "./continuous/continuous-mode";
import type { MissionCapabilityAccess } from "./mission-capabilities";
import {
  evaluateMissionBrowserUrl,
  isMissionBrowserScopedTool,
} from "./mission-browser-scope";
import {
  describeMissionAutopilotBlock,
  isMissionFullAccessGranted,
  WorkMissionValidationError,
} from "./missions";
import { applyAgentSafetyFloor } from "./agent/agent-action-floor";

const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/;
const MAX_ACTION_PAYLOAD_BYTES = 64 * 1024;
const MAX_CANONICAL_DEPTH = 12;
const BLOCKED_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const RISK_SEVERITY: Record<WorkMissionRiskClass, number> = {
  read: 0,
  draft: 1,
  write: 2,
  publish: 3,
  financial: 4,
  destructive: 5,
  credential: 6,
  admin: 7,
};

const nativeRiskEntries: Array<[WorkMissionRiskClass, string[]]> = [
  [
    "read",
    [
      "getCurrentDate",
      "getSlaveWorkspace",
      "askUser",
      "requestBrowserConnection",
      "searchWeb",
      "fetchWebPage",
      "generateMap",
      "getCollectionsOverview",
      "getCollectionsBreakdown",
      "getRevenue",
      "getRevenueBreakdown",
      "getOrders",
      "getOrderDetails",
      "getTopProducts",
      "getProductDetails",
      "getInventoryStatus",
      "comparePerformance",
      "getCustomerMetrics",
      "searchMemories",
      "listCompanyFacts",
      "planBusinessSetup",
      "listPlaybooks",
      "suggestPlaybookFromTask",
      "getRecentInsights",
      "scanBusinessRisks",
      "calculateRunway",
      "getYouTubeChannelStats",
      "getTopYouTubeVideos",
      "getYouTubeVideoPerformance",
      "getYouTubeComments",
      "getInstagramAccountStats",
      "getTopInstagramPosts",
      "getInstagramPostPerformance",
      "getInstagramComments",
      "getProductReviews",
      "getReviewSummary",
      "getGoogleAnalyticsOverview",
      "getGoogleAnalyticsTopPages",
      "getGoogleAnalyticsTrafficSources",
      "getWebsiteOverview",
      "getTopPages",
      "getTrafficSources",
      "getIntegrationStatus",
      "getGmailInboxSummary",
      "getRecentGmailMessages",
      "searchGmailMessages",
      "getGmailSettings",
      "getGmailThread",
      "runWhispernetAnalysis",
      "getTradingOpinion",
      "getBestTradeOpportunity",
      "getVerifiedTraderSignals",
      "listDirectory",
      "readFile",
      "listWorkflowTemplates",
      "getWorkflowStatus",
      "analyzeMedia",
      "listCloudFiles",
      "downloadCloudFile",
      "getCalendarEvents",
      "findFreeTime",
      "listSlackChannels",
      "readSlackChannel",
      "searchNotion",
      "getRealEstateWorkspaces",
      "getRealEstateDailyBriefing",
      "searchRealEstateProperties",
      "getRealEstateContactBrief",
      "matchRealEstateProperties",
      "getRealEstateInquirySuggestions",
      "reviewRealEstateViewingConfirmation",
      "geocode",
      ...OSINT_TOOL_NAMES,
      "askOwner",
      "checkSavedLogins",
      "getOperatingProfile",
      "searchGoogleDrive",
      "readGoogleDriveFile",
      "computerStatus",
      "computerReadFile",
      "computerListFiles",
      // Names and domains of the owner's API keys; never a key.
      "listApiKeys",
      // Websites as APIs: read operations only, at the site's own pace.
      "webApiListSites",
      "webApiListOperations",
      "webApiCall",
      "webApiScout",
      "webApiVerify",
    ],
  ],
  [
    "draft",
    [
      // The cloud computer is isolated: no user credentials, package-registry
      // egress only. What it produces is a private artifact for review.
      "computerRun",
      // Its own cloud desktop (screen, browser): isolated, no user logins.
      "computerDesktop",
      "windowsComputer",
      "computerWriteFile",
      "prepareGmailMessage",
      "draftGmailReply",
      "generateDocument",
      // Private files for the owner to review; nothing is sent or published.
      "generatePresentation",
      "revisePresentation",
      // Private to the owner; sharing the link is their own button, never a worker's.
      "buildSharedPage",
      "generateImage",
      "auditSeo",
      "generateSubtitles",
      "proposeRealEstateViewing",
      "planWorkflow",
      // Private to the owner: a login stored encrypted, or a note of what a reply taught.
      "findLoginInMemories",
      "prepareNewLogin",
      "recordReplyFeedback",
      // Saves a new read operation to the owner's own web API list.
      "webApiTeach",
    ],
  ],
  [
    "write",
    [
      "saveMemory",
      "setCompanyFact",
      "teachPlaybook",
      "undoCompanyFact",
      "forgetCompanyFact",
      "manageSlaveTeam",
      "handOffToSlave",
      "firecrawlInteract",
      "runBrowserTask",
      "controlBrowserSession",
      "stopBrowserSession",
      "executeWorkflow",
      "recreateYouTubeVideoFrameByFrame",
      "uploadCloudFile",
      "createCalendarEvent",
      "updateCalendarEvent",
      "updateProfile",
      "saveRealEstateContact",
      "saveRealEstateProperty",
      "linkRealEstateGmailThread",
      "acceptRealEstateInquirySuggestion",
      "dismissRealEstateInquirySuggestion",
      "confirmRealEstateViewing",
      "createNotionPage",
      "updateNotionPage",
      "createGoogleDriveFile",
      // A request to the owner's own API with their key; it can change data there.
      "callApiWithKey",
    ],
  ],
  ["publish", ["sendSlackMessage", "sendGmailMessage"]],
  // Opens a sign-in window on the owner's desktop; the owner signs in themselves.
  ["credential", ["webApiLogin"]],
  ["admin", ["runTerminalCommand", "writeFile", "appendFile"]],
];

const NATIVE_TOOL_RISKS = new Map<string, WorkMissionRiskClass>();
for (const [risk, toolNames] of nativeRiskEntries) {
  toolNames.forEach((toolName) => NATIVE_TOOL_RISKS.set(toolName, risk));
}

export function getNativeMissionToolRisk(toolName: string) {
  return NATIVE_TOOL_RISKS.get(toolName) ?? null;
}

const missionActionSchema = z
  .object({
    id: z.string().trim().min(1).max(200).regex(IDENTIFIER_PATTERN),
    cycleId: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(IDENTIFIER_PATTERN)
      .nullable()
      .optional(),
    capabilityId: z.string().trim().min(1).max(200).regex(IDENTIFIER_PATTERN),
    toolName: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(IDENTIFIER_PATTERN)
      .nullable()
      .optional(),
    mcpServerId: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(IDENTIFIER_PATTERN)
      .nullable()
      .optional(),
    operationName: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(IDENTIFIER_PATTERN)
      .nullable()
      .optional(),
    risk: z.enum([
      "read",
      "draft",
      "write",
      "publish",
      "financial",
      "destructive",
      "credential",
      "admin",
    ]),
    riskSource: z.enum(["native_registry", "connector_manifest"]).optional(),
    destination: z.string().trim().min(1).max(1_000).nullable().optional(),
    arguments: z.record(z.string(), z.unknown()),
    modelCostCents: z.number().int().min(0).max(1_000_000),
    externalSpendCents: z.number().int().min(0).max(100_000_000),
  })
  .strict()
  .superRefine((action, context) => {
    const hasNativeTool = Boolean(action.toolName);
    const hasMcpOperation = Boolean(action.mcpServerId && action.operationName);
    if (hasNativeTool === hasMcpOperation) {
      context.addIssue({
        code: "custom",
        path: ["toolName"],
        message:
          "An action must identify exactly one native tool or one MCP server operation.",
      });
    }
    if ((action.mcpServerId || action.operationName) && !hasMcpOperation) {
      context.addIssue({
        code: "custom",
        path: ["operationName"],
        message: "MCP actions require both server and operation identifiers.",
      });
    }
    if (hasMcpOperation && action.riskSource !== "connector_manifest") {
      context.addIssue({
        code: "custom",
        path: ["riskSource"],
        message: "MCP action risk must come from the connector manifest.",
      });
    }
  });

export type MissionAction = z.input<typeof missionActionSchema>;
export type NormalizedMissionAction = z.output<typeof missionActionSchema>;
export type MissionPolicyDecisionType = "allow" | "require_approval" | "deny";

export type MissionPolicyDecision = {
  decision: MissionPolicyDecisionType;
  reasons: string[];
  action: NormalizedMissionAction;
  actionDigest: string;
};

function parseAction(input: unknown) {
  const result = missionActionSchema.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new WorkMissionValidationError(
      `${issue?.path.join(".") || "action"}: ${
        issue?.message || "Action is invalid."
      }`
    );
  }

  const action = result.data;
  if (action.toolName) {
    const registeredRisk = NATIVE_TOOL_RISKS.get(action.toolName);
    if (!registeredRisk) {
      throw new WorkMissionValidationError(
        `Native tool '${action.toolName}' has no mission risk classification.`
      );
    }
    action.risk =
      RISK_SEVERITY[action.risk] >= RISK_SEVERITY[registeredRisk]
        ? action.risk
        : registeredRisk;
    action.riskSource = "native_registry";
  }

  return action;
}

type CanonicalJson =
  | null
  | boolean
  | number
  | string
  | CanonicalJson[]
  | { [key: string]: CanonicalJson };

function canonicalizeJson(value: unknown, depth = 0): CanonicalJson {
  if (depth > MAX_CANONICAL_DEPTH) {
    throw new WorkMissionValidationError("Action payload exceeds the nesting limit.");
  }
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new WorkMissionValidationError("Action payload contains a non-finite number.");
    }
    return value;
  }
  if (Array.isArray(value)) {
    if (value.length > 1_000) {
      throw new WorkMissionValidationError("Action payload contains an oversized array.");
    }
    return value.map((item) => canonicalizeJson(item, depth + 1));
  }
  if (typeof value === "object") {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new WorkMissionValidationError("Action payload must contain plain JSON objects.");
    }
    const result: Record<string, CanonicalJson> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      if (BLOCKED_OBJECT_KEYS.has(key)) {
        throw new WorkMissionValidationError(
          `Action payload key '${key}' is not allowed.`
        );
      }
      result[key] = canonicalizeJson(
        (value as Record<string, unknown>)[key],
        depth + 1
      );
    }
    return result;
  }

  throw new WorkMissionValidationError("Action payload must be valid JSON data.");
}

export function canonicalMissionActionPayload(
  mission: Pick<WorkMission, "id" | "version">,
  actionInput: MissionAction | NormalizedMissionAction
) {
  const action = parseAction(actionInput);
  const payload = canonicalizeJson({
    mission_id: mission.id,
    contract_version: mission.version,
    action_id: action.id,
    cycle_id: action.cycleId ?? null,
    capability_id: action.capabilityId,
    tool_name: action.toolName ?? null,
    mcp_server_id: action.mcpServerId ?? null,
    operation_name: action.operationName ?? null,
    risk: action.risk,
    risk_source: action.riskSource ?? null,
    destination: action.destination ?? null,
    arguments: action.arguments,
    model_cost_cents: action.modelCostCents,
    external_spend_cents: action.externalSpendCents,
  });
  const serialized = JSON.stringify(payload);
  if (Buffer.byteLength(serialized, "utf8") > MAX_ACTION_PAYLOAD_BYTES) {
    throw new WorkMissionValidationError("Action payload exceeds 64 KiB.");
  }
  return { action, payload, serialized };
}

export function digestMissionAction(
  mission: Pick<WorkMission, "id" | "version">,
  action: MissionAction | NormalizedMissionAction
) {
  return createHash("sha256")
    .update(canonicalMissionActionPayload(mission, action).serialized, "utf8")
    .digest("hex");
}

function deny(
  action: NormalizedMissionAction,
  actionDigest: string,
  reasons: string[]
): MissionPolicyDecision {
  return { decision: "deny", reasons, action, actionDigest };
}

/**
 * The owner's boundary rules for this evaluation. `unavailable` means they
 * could not be read, which refuses everything: a limit that cannot be checked
 * is a limit that cannot be shown to hold. Omitted means no owner rules apply,
 * which is what a caller that predates boundaries gets.
 */
export type MissionBoundaries = readonly BoundaryRule[] | "unavailable";

type MissionPolicyInput = {
  mission: WorkMission;
  access: MissionCapabilityAccess;
  workerId: string;
  action: MissionAction | unknown;
  now?: string;
  boundaries?: MissionBoundaries;
};

/**
 * The one place every mission action is judged before it can execute. The
 * mission's stored policy decides first; the platform safety floor then clamps
 * the result, so nothing a mission, an autopilot grant, or a stored policy says
 * can let an outbound, public, financial, or write action run unapproved.
 */
export function evaluateMissionActionPolicy(
  input: MissionPolicyInput
): MissionPolicyDecision {
  const floored = applyAgentSafetyFloor(evaluateContractPolicy(input), {
    // Honoured only while the owner's confirmed grant is current for this exact
    // contract; otherwise the careful floor applies.
    fullAccess: isMissionFullAccessGranted(input.mission),
  });
  const bounded = applyOwnerBoundaries(floored, input.boundaries, input.mission.coworker_id);
  return applySentinel(bounded);
}

/**
 * The Sentinel reviews last, on the action as it will actually run, and like the
 * boundaries it only tightens: a block refuses, a review sends an action that
 * would have run on its own to the owner, and neither can ever allow anything.
 */
function applySentinel(decision: MissionPolicyDecision): MissionPolicyDecision {
  if (decision.decision === "deny") return decision;
  const review = reviewActionWithSentinel({
    toolName: decision.action.toolName,
    mcpServerId: decision.action.mcpServerId,
    operationName: decision.action.operationName,
    risk: decision.action.risk,
    destination: decision.action.destination,
    arguments: decision.action.arguments,
  });
  if (review.verdict === "clear") return decision;
  const reasons = [...decision.reasons, ...describeSentinelFindings(review.findings)];
  if (review.verdict === "block") return { ...decision, decision: "deny", reasons };
  return {
    ...decision,
    decision: decision.decision === "allow" ? "require_approval" : decision.decision,
    reasons,
  };
}

/**
 * Applies the owner's boundaries after the contract and the floor, and only
 * ever to tighten the outcome: a denial stays a denial, and an approval is
 * never downgraded to an allow.
 */
function applyOwnerBoundaries(
  decision: MissionPolicyDecision,
  boundaries: MissionBoundaries | undefined,
  coworkerId: string | null
): MissionPolicyDecision {
  if (boundaries === undefined || decision.decision === "deny") return decision;
  if (boundaries === "unavailable") {
    return {
      ...decision,
      decision: "deny",
      reasons: [
        ...decision.reasons,
        "Your boundaries could not be read right now, so nothing was run.",
      ],
    };
  }
  const verdict = evaluateBoundaries(
    boundaries,
    extractActionFacts({
      toolName: decision.action.toolName,
      mcpServerId: decision.action.mcpServerId,
      operationName: decision.action.operationName,
      capabilityId: decision.action.capabilityId,
      risk: decision.action.risk,
      destination: decision.action.destination,
      arguments: decision.action.arguments,
    }),
    coworkerId
  );
  if (verdict.decision === "deny") {
    return { ...decision, decision: "deny", reasons: [...decision.reasons, verdict.reason] };
  }
  if (verdict.decision === "require_approval" && decision.decision === "allow") {
    return {
      ...decision,
      decision: "require_approval",
      reasons: [...decision.reasons, verdict.reason],
    };
  }
  return decision;
}

function evaluateContractPolicy(input: MissionPolicyInput): MissionPolicyDecision {
  const now = new Date(input.now ?? Date.now());
  if (!Number.isFinite(now.getTime())) {
    throw new WorkMissionValidationError("Policy evaluation timestamp is invalid.");
  }

  const { action, serialized } = canonicalMissionActionPayload(
    input.mission,
    input.action as MissionAction
  );
  const actionDigest = createHash("sha256").update(serialized, "utf8").digest("hex");
  const reasons: string[] = [];

  if (input.mission.status !== "running") {
    reasons.push(`Mission status '${input.mission.status}' cannot execute actions.`);
  }
  if (input.mission.approved_plan_version !== input.mission.version) {
    reasons.push("The current contract version has no approved plan.");
  }
  if (input.mission.lease_owner !== input.workerId) {
    reasons.push("The worker does not own the active mission lease.");
  }
  const leaseExpiry = input.mission.lease_expires_at
    ? new Date(input.mission.lease_expires_at)
    : null;
  if (!leaseExpiry || !Number.isFinite(leaseExpiry.getTime()) || leaseExpiry <= now) {
    reasons.push("The mission lease is missing or expired.");
  }

  if (action.toolName) {
    if (!input.access.builtInAbilityIds.includes(action.capabilityId)) {
      reasons.push("The native capability is outside the resolved mission scope.");
    }
    if (!input.access.allowedToolNames.includes(action.toolName)) {
      reasons.push("The native tool is outside the resolved mission scope.");
    }
    if (isMissionBrowserScopedTool(action.toolName)) {
      const parameterUrl =
        typeof action.arguments.url === "string" ? action.arguments.url : null;
      const destination = action.destination ?? parameterUrl;
      if (!destination) {
        reasons.push("Browser actions require an explicit public destination URL.");
      } else {
        const browserDecision = evaluateMissionBrowserUrl(destination, {
          access: input.access.browserAccess,
          domains: input.access.browserDomains,
        });
        if (!browserDecision.allowed) reasons.push(browserDecision.reason);
      }
    }
  } else {
    if (action.capabilityId !== "mcp-extensions") {
      reasons.push("MCP actions must use the MCP extension capability.");
    }
    if (
      !action.mcpServerId ||
      !input.access.allowedMcpServerIds.includes(action.mcpServerId)
    ) {
      reasons.push("The MCP server is outside the resolved mission scope.");
    }
  }

  // Autopilot spends and publishes without asking, so its authorization is
  // re-checked on every single action rather than once at claim time. A grant
  // revoked mid-cycle stops the very next action.
  const autopilotBlock = describeMissionAutopilotBlock(input.mission);
  if (autopilotBlock) reasons.push(autopilotBlock);

  if (input.mission.action_policy.deny.includes(action.risk)) {
    reasons.push(`The mission policy denies risk class '${action.risk}'.`);
  }
  if (
    action.externalSpendCents > 0 &&
    action.risk !== "financial"
  ) {
    reasons.push("External spend must be classified as financial risk.");
  }
  // A write that runs on its own under full access need not name a destination:
  // there is no owner reading it first. Anything that waits for approval still
  // must, because the owner approves that exact destination.
  const needsDestination =
    action.risk === "publish" ||
    action.risk === "financial" ||
    (action.risk === "write" && !isMissionFullAccessGranted(input.mission));
  if (needsDestination && !action.destination) {
    reasons.push("The action requires an explicit destination.");
  }
  if (
    !isContinuousMission(input.mission) &&
    input.mission.usage.actions >= input.mission.budget.max_total_actions
  ) {
    reasons.push("The mission action budget is exhausted.");
  }
  // A model ceiling of zero means "no ceiling" everywhere else the mission
  // engine reads it, so it must here too.
  if (
    input.mission.budget.model_cost_limit_cents > 0 &&
    input.mission.usage.model_cost_cents + action.modelCostCents >
      input.mission.budget.model_cost_limit_cents
  ) {
    reasons.push("The mission model-cost budget would be exceeded.");
  }
  if (
    input.mission.usage.external_spend_cents + action.externalSpendCents >
    input.mission.budget.external_spend_limit_cents
  ) {
    reasons.push("The mission external-spend budget would be exceeded.");
  }
  if (reasons.length > 0) return deny(action, actionDigest, reasons);

  if (input.mission.action_policy.require_approval.includes(action.risk)) {
    return {
      decision: "require_approval",
      reasons: [`Risk class '${action.risk}' requires exact user approval.`],
      action,
      actionDigest,
    };
  }
  if (input.mission.action_policy.auto_allow.includes(action.risk)) {
    return {
      decision: "allow",
      reasons: [`Risk class '${action.risk}' is allowed by the active contract.`],
      action,
      actionDigest,
    };
  }

  return deny(action, actionDigest, [
    `Risk class '${action.risk}' has no allow rule in the active contract.`,
  ]);
}
