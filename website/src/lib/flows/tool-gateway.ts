import { asSchema } from "@ai-sdk/provider-utils";
import type { Firestore } from "firebase-admin/firestore";

import { toJsonValue, truncate } from "./json";
import { classifyConnectorTool, classifyNativeTool } from "./policy";
import { FlowError, type FlowRisk } from "./types";
import type { ToolGateway, ToolInfo } from "./services-types";

type ExecutableTool = {
  description?: string;
  inputSchema?: unknown;
  needsApproval?: unknown;
  execute: (input: unknown, options: { toolCallId: string; messages: unknown[]; abortSignal?: AbortSignal }) => unknown;
};

function isExecutable(value: unknown): value is ExecutableTool {
  return Boolean(value) && typeof value === "object" && typeof (value as { execute?: unknown }).execute === "function";
}

function isAsyncIterable(value: unknown): value is AsyncIterable<unknown> {
  return Boolean(value) && typeof (value as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator] === "function";
}

/**
 * Exposes Rearvy's tool registry to automations through the policy allowlist.
 * The registry is built once per run, on first use, for the automation's owner
 * and with nothing that needs a desktop, a browser session or a person.
 */
export function createToolGateway(
  db: Firestore,
  userId: string,
  options: { chatId?: string | null; registry?: () => Promise<Record<string, unknown>> } = {}
): ToolGateway {
  let registryPromise: Promise<Record<string, unknown>> | null = null;
  const registry = () => {
    registryPromise ??=
      options.registry?.() ??
      // Loaded on first use: the registry pulls in every tool module.
      import("@/lib/ai/tools").then(({ createToolRegistry }) =>
        createToolRegistry(
          { userId, adminDb: db, chatId: options.chatId ?? null, projectId: null, isDesktopApp: false },
          {
            includeWebTools: true,
            includeBrowserTools: false,
            includeTerminalTools: false,
            includeFLERBAITools: false,
            includeMcpTools: false,
            includeConnectorTools: true,
            // Sending is possible, but only behind an approval node (see graph policy).
            includeMissionOnlyTools: true,
            allowedToolNames: null,
          }
        )
      );
    return registryPromise;
  };

  function infoFor(name: string, tool: unknown): ToolInfo | null {
    if (!isExecutable(tool)) return null;
    const risk: FlowRisk | null = classifyNativeTool(name) ?? classifyConnectorTool(name, (tool as ExecutableTool).needsApproval);
    if (!risk || risk === "blocked") return null;
    return {
      name,
      description: truncate(String((tool as ExecutableTool).description ?? name), 400),
      risk,
      needsApproval: Boolean((tool as ExecutableTool).needsApproval),
    };
  }

  return {
    async list() {
      const tools = await registry();
      return Object.entries(tools)
        .map(([name, tool]) => infoFor(name, tool))
        .filter((info): info is ToolInfo => info !== null)
        .sort((a, b) => a.name.localeCompare(b.name));
    },

    async describe(name) {
      const tools = await registry();
      return infoFor(name, tools[name]);
    },

    async invoke(name, args, { signal }) {
      const tools = await registry();
      const tool = tools[name];
      const info = infoFor(name, tool);
      if (!info || !isExecutable(tool)) throw new FlowError("policy", `Tool '${name}' is not available to automations.`);

      let input: unknown = args;
      if (tool.inputSchema) {
        const schema = asSchema(tool.inputSchema as Parameters<typeof asSchema>[0]);
        if (schema.validate) {
          const checked = await schema.validate(args);
          if (!checked.success) {
            throw new FlowError("validation", `Invalid arguments for ${name}: ${truncate(checked.error.message, 300)}`);
          }
          input = checked.value;
        }
      }

      let result: unknown = await tool.execute(input, { toolCallId: `flow_${Date.now().toString(36)}`, messages: [], abortSignal: signal });
      if (isAsyncIterable(result)) {
        let last: unknown;
        for await (const chunk of result) last = chunk;
        result = last;
      }
      return toJsonValue(result);
    },
  };
}
