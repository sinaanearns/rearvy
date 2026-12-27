import type { WorkMissionCapabilityScope } from "@/lib/firebase/schema";
import {
  BUILT_IN_ABILITY_IDS,
  BUILT_IN_ABILITY_TOOL_NAMES,
  OWNER_CONTACT_ABILITY_ID,
  OWNER_CONTACT_TOOL_NAMES,
} from "./abilities";

export type MissionCapabilityAvailability = {
  availableAbilityIds: Iterable<string>;
  availableToolNames: Iterable<string>;
  connectedMcpServerIds: Iterable<string>;
  availableBrowserDomains?: Iterable<string>;
  availableLocalFolderIds?: Iterable<string>;
  isDesktopApp?: boolean;
};

export type MissionCapabilityAccess = {
  builtInAbilityIds: string[];
  mcpServerIds: string[];
  includeWebTools: boolean;
  includeBrowserTools: boolean;
  includeTerminalTools: boolean;
  includeFLERBAITools: boolean;
  allowedToolNames: string[];
  allowedMcpServerIds: string[];
  browserAccess: WorkMissionCapabilityScope["browser_access"];
  browserDomains: string[];
  localFolderIds: string[];
};

function selectedIntersection(
  selected: Iterable<string>,
  available: Iterable<string>
) {
  const availableSet = new Set(available);
  return Array.from(new Set(selected)).filter((value) => availableSet.has(value));
}

function toolsForAbilities(abilityIds: Iterable<string>) {
  const tools = new Set<string>();
  for (const abilityId of abilityIds) {
    for (const toolName of BUILT_IN_ABILITY_TOOL_NAMES[abilityId] ?? []) {
      tools.add(toolName);
    }
  }
  return tools;
}

function includesAny(values: Iterable<string>, candidates: Iterable<string>) {
  const candidateSet = new Set(candidates);
  return Array.from(values).some((value) => candidateSet.has(value));
}

export function resolveMissionCapabilityAccess(
  scope: WorkMissionCapabilityScope,
  availability: MissionCapabilityAvailability
): MissionCapabilityAccess {
  const platformAbilitySet = new Set(BUILT_IN_ABILITY_IDS);
  const runtimeAbilitySet = new Set(availability.availableAbilityIds);
  const selectedAbilityIds =
    scope.tool_access === "all_available"
      ? Array.from(runtimeAbilitySet)
      : Array.from(new Set(scope.ability_ids));
  // Asking the owner is not a power, it is how a worker avoids getting stuck, so
  // every task has it whatever abilities it was given.
  if (runtimeAbilitySet.has(OWNER_CONTACT_ABILITY_ID)) {
    selectedAbilityIds.push(OWNER_CONTACT_ABILITY_ID);
  }
  const abilityIds = Array.from(new Set(selectedAbilityIds)).filter(
    (abilityId) =>
      platformAbilitySet.has(abilityId) && runtimeAbilitySet.has(abilityId)
  );
  const abilityIdSet = new Set(abilityIds);
  const declaredToolSet = toolsForAbilities(abilityIds);
  const runtimeToolSet = new Set(availability.availableToolNames);
  const terminalToolSet = toolsForAbilities(["terminal-files"]);
  const isDesktopApp = availability.isDesktopApp === true;

  const selectedToolNames =
    scope.tool_access === "all_available"
      ? Array.from(runtimeToolSet)
      : Array.from(new Set([...scope.tool_names, ...OWNER_CONTACT_TOOL_NAMES]));
  const allowedToolNames = selectedToolNames.filter(
    (toolName) =>
      (scope.tool_access === "all_available" || declaredToolSet.has(toolName)) &&
      runtimeToolSet.has(toolName) &&
      (isDesktopApp || !terminalToolSet.has(toolName))
  );

  const allowedMcpServerIds =
    scope.mcp_access === "all_connected"
      ? Array.from(new Set(availability.connectedMcpServerIds))
      : abilityIdSet.has("mcp-extensions")
        ? selectedIntersection(scope.mcp_server_ids, availability.connectedMcpServerIds)
        : [];
  const browserDomains = abilityIdSet.has("browser-operator")
    ? selectedIntersection(
        scope.browser_domains,
        availability.availableBrowserDomains ?? []
      )
    : [];
  const localFolderIds =
    isDesktopApp && abilityIdSet.has("terminal-files")
      ? selectedIntersection(
          scope.local_folder_ids,
          availability.availableLocalFolderIds ?? []
        )
      : [];

  const webToolNames = toolsForAbilities(["web-research"]);
  const browserToolNames = toolsForAbilities([
    "browser-operator",
    "presentation-planning",
  ]);

  return {
    builtInAbilityIds: abilityIds,
    mcpServerIds: allowedMcpServerIds,
    includeWebTools:
      abilityIdSet.has("web-research") &&
      includesAny(allowedToolNames, webToolNames),
    includeBrowserTools:
      (abilityIdSet.has("browser-operator") ||
        abilityIdSet.has("presentation-planning")) &&
      includesAny(allowedToolNames, browserToolNames),
    includeTerminalTools:
      isDesktopApp &&
      abilityIdSet.has("terminal-files") &&
      includesAny(allowedToolNames, terminalToolSet),
    includeFLERBAITools: false,
    allowedToolNames,
    allowedMcpServerIds,
    browserAccess: scope.browser_access,
    browserDomains,
    localFolderIds,
  };
}
