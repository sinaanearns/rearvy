import "server-only";

import { randomUUID } from "node:crypto";
import { asSchema, safeValidateTypes, type Tool } from "@ai-sdk/provider-utils";
import type { Firestore } from "firebase-admin/firestore";

import { createToolRegistry } from "@/lib/ai/tools";
import type { ToolContext } from "@/lib/ai/types";
import {
  filterPublicApiToolNames,
  getPublicApiToolAccess,
  type PublicApiToolMode,
} from "./public-api-tool-policy";
import { PublicApiValidationError } from "./public-api-contracts";
import { runWithApiUsageMeter, type ApiUsageMeter } from "./api-usage-meter";

const MAX_TOOL_SCHEMA_CHARACTERS = 16_000;

function isExecutableTool(value: unknown): value is Tool {
  return Boolean(
    value &&
      typeof value === "object" &&
      "inputSchema" in value &&
      "execute" in value &&
      typeof value.execute === "function"
  );
}

function createContext(input: {
  userId: string;
  db: Firestore;
  projectId?: string | null;
  providerModel?: string | null;
}): ToolContext {
  return {
    userId: input.userId,
    adminDb: input.db,
    chatId: null,
    projectId: input.projectId ?? null,
    chatProviderModel: input.providerModel ?? null,
    isDesktopApp: false,
    browserAutoApprove: false,
  };
}

export async function createPublicApiToolRegistry(input: {
  userId: string;
  db: Firestore;
  mode: PublicApiToolMode;
  requestedToolNames?: readonly string[] | null;
  projectId?: string | null;
  providerModel?: string | null;
  /**
   * When set, every tool runs inside this meter, so the web searches, nested
   * model calls and embeddings it makes are billed to the request. The meter
   * is entered here rather than around the caller because the AI SDK may run
   * a tool from a stream consumer's context.
   */
  usageMeter?: ApiUsageMeter | null;
  /**
   * Chat only: the total bytes of tool results the model may re-read in this
   * request. A result beyond it is shortened, so the growth of later steps'
   * input stays within the credit hold that was sized for it.
   */
  toolResultByteBudget?: number | null;
}) {
  const allowedToolNames = filterPublicApiToolNames(
    input.requestedToolNames ?? null,
    input.mode
  );
  const registry = await createToolRegistry(createContext(input), {
    includeWebTools: true,
    includeBrowserTools: false,
    includeTerminalTools: false,
    includeFLERBAITools: false,
    includeMcpTools: false,
    // Third-party connector tools are installed by a Rearvy user, not by an API
    // caller. Exposing them here would let one developer's key drive another
    // developer's connector on the key owner's behalf.
    includeConnectorTools: false,
    includeMissionOnlyTools: false,
    allowedToolNames,
  });

  const tools = Object.entries(registry).filter(
    (entry): entry is [string, Tool] =>
      allowedToolNames.includes(entry[0]) && isExecutableTool(entry[1])
  );
  const usageMeter = input.usageMeter;
  const resultBudget =
    typeof input.toolResultByteBudget === "number"
      ? { remaining: Math.max(0, input.toolResultByteBudget) }
      : null;
  if (!usageMeter && !resultBudget) return Object.fromEntries(tools);

  return Object.fromEntries(
    tools.map(([name, tool]) => {
      const execute = tool.execute!;
      const meteredTool: Tool = {
        ...tool,
        execute: async (args, options) => {
          const output = await (usageMeter
            ? runWithApiUsageMeter(usageMeter, () => execute(args, options))
            : execute(args, options));
          return resultBudget ? fitToolResult(output, resultBudget) : output;
        },
      };
      return [name, meteredTool];
    })
  );
}

function truncateUtf8(value: string, maxBytes: number) {
  const buffer = Buffer.from(value, "utf8");
  if (buffer.byteLength <= maxBytes) return value;
  // Drop a trailing partial character rather than emit an invalid one.
  return buffer.subarray(0, maxBytes).toString("utf8").replace(/\uFFFD$/, "");
}

/**
 * Passes a tool result through while it fits the request's remaining
 * allowance; otherwise returns a shortened, clearly marked version of it.
 */
export function fitToolResult(output: unknown, budget: { remaining: number }): unknown {
  if (output && typeof output === "object" && Symbol.asyncIterator in output) return output;
  let serialized: string;
  try {
    serialized = JSON.stringify(output) ?? "";
  } catch {
    return output;
  }
  const bytes = Buffer.byteLength(serialized, "utf8");
  if (bytes <= budget.remaining) {
    budget.remaining -= bytes;
    return output;
  }
  const allowed = budget.remaining;
  budget.remaining = 0;
  return {
    truncated: true,
    note:
      "This tool result was shortened to fit the tool output this request can use. Ask for a narrower result to see more.",
    partial: truncateUtf8(serialized, allowed),
  };
}

/**
 * Input tokens the tool definitions (names, descriptions, JSON schemas) add
 * to every model step. A credit hold must count them on each step.
 */
export async function estimateToolDefinitionTokens(tools: Record<string, Tool> | undefined) {
  if (!tools) return 0;
  let bytes = 0;
  for (const [name, tool] of Object.entries(tools)) {
    let schema: unknown = {};
    try {
      schema = await asSchema(tool.inputSchema).jsonSchema;
    } catch {
      // Counted without its schema rather than failing the request.
    }
    bytes += Buffer.byteLength(JSON.stringify({ name, description: tool.description ?? "", schema }), "utf8");
  }
  return Math.ceil(bytes / 4);
}

export async function describePublicApiTools(input: {
  userId: string;
  db: Firestore;
}) {
  const registry = await createPublicApiToolRegistry({
    ...input,
    mode: "direct",
  });

  return Promise.all(
    Object.entries(registry).map(async ([name, tool]) => {
      let inputSchema: Record<string, unknown> = { type: "object" };
      try {
        const schema = await asSchema(tool.inputSchema).jsonSchema;
        const serialized = JSON.stringify(schema);
        if (serialized.length <= MAX_TOOL_SCHEMA_CHARACTERS) {
          inputSchema = JSON.parse(serialized) as Record<string, unknown>;
        }
      } catch {
        // A missing schema must not expose internals or make the catalog fail.
      }
      return {
        name,
        description: tool.description?.trim().slice(0, 1_000) || name,
        risk: getPublicApiToolAccess(name, "direct").risk,
        input_schema: inputSchema,
      };
    })
  );
}

export async function executePublicApiTool(input: {
  userId: string;
  db: Firestore;
  toolName: string;
  arguments: Record<string, unknown>;
  projectId?: string | null;
  usageMeter?: ApiUsageMeter | null;
}) {
  const access = getPublicApiToolAccess(input.toolName, "direct");
  if (!access.allowed) {
    throw new PublicApiValidationError(
      "invalid_request",
      `Tool '${input.toolName}' is not available for direct API execution. Use an approval-gated automation for consequential actions.`
    );
  }

  const registry = await createPublicApiToolRegistry({
    ...input,
    mode: "direct",
    requestedToolNames: [input.toolName],
  });
  const tool = registry[input.toolName];
  if (!tool?.execute) {
    throw new PublicApiValidationError(
      "invalid_request",
      `Tool '${input.toolName}' is not currently available.`
    );
  }

  const validation = await safeValidateTypes<Record<string, unknown>>({
    value: input.arguments,
    schema: tool.inputSchema,
  });
  if (!validation.success) {
    throw new PublicApiValidationError(
      "invalid_request",
      `Arguments for tool '${input.toolName}' are invalid.`
    );
  }

  const output = await tool.execute(validation.value, {
    toolCallId: `api-${randomUUID()}`,
    messages: [],
  });

  return {
    tool: input.toolName,
    risk: access.risk,
    output,
  };
}
