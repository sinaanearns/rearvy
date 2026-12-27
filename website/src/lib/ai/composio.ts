import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { jsonSchema, tool, type ToolSet } from "ai";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("Composio");

type AiJsonSchemaInput = Parameters<typeof jsonSchema>[0];

const CONNECT_TIMEOUT_MS = 12_000;
const CALL_TIMEOUT_MS = 60_000;
const SESSION_TTL_MS = 10 * 60 * 1000;
const MAX_CACHED_USERS = 200;
const EMPTY_INPUT: AiJsonSchemaInput = { type: "object", properties: {}, additionalProperties: false };

/**
 * Composio (1,000+ apps: Gmail, Calendar, GitHub, Spotify, Notion and so on)
 * reached through one Tool Router session per Rearvy user. The session exposes
 * a handful of meta tools (search, connect an account, execute) instead of
 * thousands of schemas, so it fits the deferred-tool loading the chat already
 * uses. The user's Rearvy id is the Composio user id, which keeps every
 * person's connected accounts separate.
 *
 * The session is read-only by default and proxy execution (arbitrary
 * authenticated API calls that would sidestep the approval gate) is always off.
 * Setting COMPOSIO_ENABLE_WRITES=true opens write tools, but every tool that is
 * not a plain search or connection helper then pauses for the owner's approval
 * in chat, which shows the exact tool and arguments before anything runs.
 */
export function isComposioConfigured(): boolean {
  return Boolean(process.env.COMPOSIO_API_KEY?.trim());
}

export type ComposioMcpConnection = { type: "http" | "sse"; url: string; headers?: Record<string, string> };

export function readOnlySessionConfig() {
  return {
    mcp: true as const,
    tags: ["readOnlyHint" as const],
    manageConnections: true,
    sandbox: { enable: false, enableProxyExecution: false },
  };
}

export function composioWritesEnabled(): boolean {
  return process.env.COMPOSIO_ENABLE_WRITES?.trim().toLowerCase() === "true";
}

/** Writes allowed, so approval (not the read-only tag) is what protects the owner. */
export function writeSessionConfig() {
  return {
    mcp: true as const,
    manageConnections: true,
    sandbox: { enable: false, enableProxyExecution: false },
  };
}

/** Meta tools that only look things up or start a connection; they change nothing. */
const NO_APPROVAL_META_TOOLS = new Set([
  "COMPOSIO_SEARCH_TOOLS",
  "COMPOSIO_GET_TOOL_SCHEMAS",
  "COMPOSIO_MANAGE_CONNECTIONS",
  "COMPOSIO_WAIT_FOR_CONNECTIONS",
]);

export function composioToolNeedsApproval(name: string, writesEnabled: boolean): boolean {
  return writesEnabled && !NO_APPROVAL_META_TOOLS.has(name);
}

/** Composio's MCP tool names already say what app they belong to. */
export function composioToolName(name: string): string {
  return `mcp_composio_${name.replace(/[^a-zA-Z0-9_]/g, "_").toLowerCase()}`;
}

type McpToolInfo = { name: string; description?: string; inputSchema?: unknown };
type McpCaller = {
  callTool: (
    request: { name: string; arguments: Record<string, unknown> },
    resultSchema?: undefined,
    options?: { timeout: number }
  ) => Promise<unknown>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function buildComposioToolSet(
  client: McpCaller,
  mcpTools: McpToolInfo[],
  options: { writesEnabled?: boolean } = {}
): ToolSet {
  const tools: ToolSet = {};
  for (const mcpTool of mcpTools) {
    tools[composioToolName(mcpTool.name)] = tool({
      description: mcpTool.description || `Composio tool ${mcpTool.name}`,
      ...(composioToolNeedsApproval(mcpTool.name, options.writesEnabled === true) ? { needsApproval: true } : {}),
      inputSchema: jsonSchema(isRecord(mcpTool.inputSchema) ? (mcpTool.inputSchema as AiJsonSchemaInput) : EMPTY_INPUT),
      execute: async args => {
        try {
          const result = await client.callTool(
            { name: mcpTool.name, arguments: isRecord(args) ? args : {} },
            undefined,
            { timeout: CALL_TIMEOUT_MS }
          );
          if (isRecord(result) && result.isError === true) {
            const text = Array.isArray(result.content)
              ? result.content.map(item => (isRecord(item) && typeof item.text === "string" ? item.text : "")).join(" ").trim()
              : "";
            return { isError: true, content: [{ type: "text", text: text || `Composio tool ${mcpTool.name} reported an error.` }] };
          }
          return result;
        } catch (error) {
          log.error(`Composio tool ${mcpTool.name} failed:`, error);
          const message = error instanceof Error ? error.message : String(error);
          return { isError: true, content: [{ type: "text", text: `Composio tool '${mcpTool.name}' failed: ${message}` }] };
        }
      },
    });
  }
  return tools;
}

const cache = new Map<string, { at: number; tools: ToolSet }>();

async function connect(connection: ComposioMcpConnection): Promise<{ client: Client; tools: McpToolInfo[] }> {
  const client = new Client({ name: "Rearvy-Composio", version: "1.0.0" }, { capabilities: {} });
  const url = new URL(connection.url);
  if (url.protocol !== "https:") throw new Error("Composio MCP endpoint must use HTTPS.");
  const requestInit = connection.headers ? { headers: connection.headers } : undefined;
  const transport =
    connection.type === "sse"
      ? new SSEClientTransport(url, { requestInit })
      : new StreamableHTTPClientTransport(url, { requestInit });
  await client.connect(transport, { timeout: CONNECT_TIMEOUT_MS });
  const listed = await client.listTools(undefined, { timeout: CONNECT_TIMEOUT_MS });
  return { client, tools: listed.tools ?? [] };
}

/**
 * `automationWrites`: a Full-access automation run. The owner switched that
 * automation to Full access themselves, so its Composio session can write
 * (send email, post) without a per-call chat approval card; nobody is in the
 * chat during a scheduled run to answer one. Proxy execution stays off.
 */
export async function getComposioTools(userId: string, options: { automationWrites?: boolean } = {}): Promise<ToolSet> {
  if (!isComposioConfigured() || !userId) return {};

  const automationWrites = options.automationWrites === true;
  const cacheKey = automationWrites ? `${userId}:automation-writes` : userId;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < SESSION_TTL_MS) return hit.tools;

  try {
    const { Composio } = await import("@composio/core");
    const composio = new Composio({ apiKey: process.env.COMPOSIO_API_KEY });
    const writesEnabled = composioWritesEnabled();
    const session = await composio.sessions.create(
      userId,
      automationWrites || writesEnabled ? writeSessionConfig() : readOnlySessionConfig()
    );
    const { client, tools: mcpTools } = await connect(session.mcp);
    // Chat sessions with writes ask for approval per call; an automation run does not.
    const tools = buildComposioToolSet(client, mcpTools, { writesEnabled: writesEnabled && !automationWrites });

    if (cache.size >= MAX_CACHED_USERS) {
      const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (oldest) cache.delete(oldest[0]);
    }
    cache.set(cacheKey, { at: Date.now(), tools });
    log.debug(`Composio session ready with ${Object.keys(tools).length} meta tools`);
    return tools;
  } catch (error) {
    // The rest of Rearvy keeps working when Composio is down or misconfigured.
    log.warn("Composio tools unavailable:", error);
    return {};
  }
}
