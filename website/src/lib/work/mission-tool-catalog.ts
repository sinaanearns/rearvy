import "server-only";

import { asSchema, type Tool } from "@ai-sdk/provider-utils";
import type { Firestore } from "firebase-admin/firestore";
import type { ToolContext } from "@/lib/ai/types";

import { normalizeMcpServerDocument } from "@/lib/ai/mcp/server-config";
import { createToolRegistry } from "@/lib/ai/tools";
import { COLLECTIONS, type WorkMission } from "@/lib/firebase/schema";
import {
  BUILT_IN_ABILITY_IDS,
  BUILT_IN_ABILITY_TOOL_NAMES,
} from "./abilities";
import {
  resolveMissionCapabilityAccess,
  type MissionCapabilityAccess,
} from "./mission-capabilities";
import type { MissionToolDescriptor } from "./mission-plan";
import { getNativeMissionToolRisk } from "./mission-policy";

const MAX_SCHEMA_CHARACTERS = 12_000;

function isExecutableTool(value: unknown): value is Tool {
  return Boolean(
    value &&
      typeof value === "object" &&
      "inputSchema" in value &&
      "execute" in value &&
      typeof value.execute === "function"
  );
}

function capabilityForTool(toolName: string) {
  for (const abilityId of BUILT_IN_ABILITY_IDS) {
    if ((BUILT_IN_ABILITY_TOOL_NAMES[abilityId] ?? []).includes(toolName)) {
      return abilityId;
    }
  }
  return null;
}

async function safeInputSchema(tool: Tool) {
  try {
    const schema = await asSchema(tool.inputSchema).jsonSchema;
    const serialized = JSON.stringify(schema);
    return serialized.length <= MAX_SCHEMA_CHARACTERS
      ? (JSON.parse(serialized) as Record<string, unknown>)
      : { type: "object" };
  } catch {
    return { type: "object" };
  }
}

export type MissionToolEnvironment = {
  access: MissionCapabilityAccess;
  catalog: MissionToolDescriptor[];
  nativeTools: Record<string, Tool>;
};

export async function createMissionToolEnvironment(
  db: Firestore,
  mission: WorkMission,
  options: {
    isDesktopApp?: boolean;
    onBrowserSessionUpdate?: ToolContext["onBrowserSessionUpdate"];
  } = {}
): Promise<MissionToolEnvironment> {
  const isDesktopApp = options.isDesktopApp === true;
  const [rawRegistry, mcpSnapshot] = await Promise.all([
    createToolRegistry(
      {
        userId: mission.user_id,
        adminDb: db,
        chatId: null,
        projectId: null,
        coworkerId: mission.coworker_id,
        missionId: mission.id,
        isDesktopApp,
        browserAutoApprove: false,
        browserAccess: mission.capability_scope.browser_access,
        browserDomains: mission.capability_scope.browser_domains,
        onBrowserSessionUpdate: options.onBrowserSessionUpdate,
      },
      {
        includeWebTools: true,
        includeBrowserTools: true,
        includeTerminalTools: isDesktopApp,
        includeFLERBAITools: isDesktopApp,
        includeMcpTools: false,
        // Mission capabilities are classified as native or mcp and gated by
        // `resolveMissionCapabilityAccess`. A connector tool here would be
        // mistaken for a native capability and skip that gate; missions reach
        // third-party platforms through MCP until a connector descriptor exists.
        includeConnectorTools: false,
        includeMissionOnlyTools: true,
        allowedToolNames: null,
      }
    ),
    db
      .collection(COLLECTIONS.MCP_SERVERS)
      .where("user_id", "==", mission.user_id)
      .where("is_active", "==", true)
      .get(),
  ]);

  const executableRegistry = Object.fromEntries(
    Object.entries(rawRegistry).filter(
      (entry): entry is [string, Tool] => isExecutableTool(entry[1])
    )
  );
  const mcpServers = mcpSnapshot.docs.map((document) =>
    normalizeMcpServerDocument(document.id, document.data())
  );
  const access = resolveMissionCapabilityAccess(mission.capability_scope, {
    availableAbilityIds: BUILT_IN_ABILITY_IDS,
    availableToolNames: Object.keys(executableRegistry),
    connectedMcpServerIds: mcpServers.map((server) => server.id),
    availableBrowserDomains: mission.capability_scope.browser_domains,
    availableLocalFolderIds: mission.capability_scope.local_folder_ids,
    isDesktopApp,
  });

  const nativeEntries = await Promise.all(
    access.allowedToolNames.map(async (toolName) => {
      const tool = executableRegistry[toolName];
      const capabilityId = capabilityForTool(toolName);
      const risk = getNativeMissionToolRisk(toolName);
      if (!tool || !capabilityId || !risk) return null;
      return {
        kind: "native" as const,
        capabilityId,
        toolName,
        mcpServerId: null,
        operationName: null,
        description: tool.description?.trim().slice(0, 1_000) || toolName,
        risk,
        inputSchema: await safeInputSchema(tool),
      } satisfies MissionToolDescriptor;
    })
  );
  const nativeCatalog = nativeEntries.filter(
    (entry): entry is NonNullable<typeof entry> => entry !== null
  );
  const allowedNativeToolNames = new Set(
    nativeCatalog.map((descriptor) => descriptor.toolName)
  );
  const nativeTools = Object.fromEntries(
    Object.entries(executableRegistry).filter(([toolName]) =>
      allowedNativeToolNames.has(toolName)
    )
  );

  const allowedMcpServerIds = new Set(access.allowedMcpServerIds);
  const mcpCatalog: MissionToolDescriptor[] = mcpServers.flatMap((server) =>
    allowedMcpServerIds.has(server.id)
      ? (server.tool_catalog ?? []).map((operation) => ({
          kind: "mcp" as const,
          capabilityId: "mcp-extensions",
          toolName: null,
          mcpServerId: server.id,
          operationName: operation.name,
          description:
            operation.description?.trim().slice(0, 1_000) ||
            `${operation.name} on ${server.name}`,
          risk: operation.risk,
          inputSchema: operation.input_schema,
        }))
      : []
  );

  return {
    access,
    catalog: [...nativeCatalog, ...mcpCatalog],
    nativeTools,
  };
}
