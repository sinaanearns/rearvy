import assert from "node:assert/strict";
import test from "node:test";

import type { WorkMissionCapabilityScope } from "@/lib/firebase/schema";
import { resolveMissionCapabilityAccess } from "./mission-capabilities";

const EMPTY_SCOPE: WorkMissionCapabilityScope = {
  tool_access: "selected",
  mcp_access: "selected",
  browser_access: "allowlist",
  ability_ids: [],
  tool_names: [],
  mcp_server_ids: [],
  browser_domains: [],
  local_folder_ids: [],
};

test("all-available mode resolves every live mission-compatible tool and connected MCP server", () => {
  const access = resolveMissionCapabilityAccess(
    {
      ...EMPTY_SCOPE,
      tool_access: "all_available",
      mcp_access: "all_connected",
      browser_access: "public_web",
    },
    {
      availableAbilityIds: ["web-research", "browser-operator", "documents"],
      availableToolNames: ["searchWeb", "runBrowserTask", "generateDocument"],
      connectedMcpServerIds: ["mcp_1", "mcp_2"],
      isDesktopApp: false,
    }
  );

  assert.deepEqual(access.allowedToolNames, [
    "searchWeb",
    "runBrowserTask",
    "generateDocument",
  ]);
  assert.deepEqual(access.allowedMcpServerIds, ["mcp_1", "mcp_2"]);
  assert.equal(access.browserAccess, "public_web");
  assert.equal(access.includeBrowserTools, true);
});

test("mission capability access grants nothing for an empty contract scope", () => {
  const access = resolveMissionCapabilityAccess(EMPTY_SCOPE, {
    availableAbilityIds: ["web-research", "browser-operator", "terminal-files"],
    availableToolNames: ["searchWeb", "runBrowserTask", "readFile"],
    connectedMcpServerIds: ["mcp_1"],
    availableBrowserDomains: ["example.com"],
    availableLocalFolderIds: ["folder_1"],
    isDesktopApp: true,
  });

  assert.deepEqual(access.builtInAbilityIds, []);
  assert.deepEqual(access.allowedToolNames, []);
  assert.deepEqual(access.allowedMcpServerIds, []);
  assert.equal(access.includeWebTools, false);
  assert.equal(access.includeBrowserTools, false);
  assert.equal(access.includeTerminalTools, false);
});

test("mission capability access intersects platform, contract, and runtime tools", () => {
  const access = resolveMissionCapabilityAccess(
    {
      ...EMPTY_SCOPE,
      ability_ids: ["web-research", "unknown-ability"],
      tool_names: ["searchWeb", "fetchWebPage", "getRevenue"],
    },
    {
      availableAbilityIds: ["web-research", "business-data"],
      availableToolNames: ["searchWeb", "getRevenue"],
      connectedMcpServerIds: [],
    }
  );

  assert.deepEqual(access.builtInAbilityIds, ["web-research"]);
  assert.deepEqual(access.allowedToolNames, ["searchWeb"]);
  assert.equal(access.includeWebTools, true);
  assert.equal(access.includeBrowserTools, false);
});

test("mission MCP, browser, and local scopes require a matching live runtime", () => {
  const scope: WorkMissionCapabilityScope = {
    tool_access: "selected",
    mcp_access: "selected",
    browser_access: "allowlist",
    ability_ids: ["browser-operator", "terminal-files", "mcp-extensions"],
    tool_names: ["runBrowserTask", "readFile", "runTerminalCommand"],
    mcp_server_ids: ["mcp_selected", "mcp_offline"],
    browser_domains: ["example.com", "private.example.com"],
    local_folder_ids: ["folder_selected", "folder_unavailable"],
  };

  const cloudAccess = resolveMissionCapabilityAccess(scope, {
    availableAbilityIds: scope.ability_ids,
    availableToolNames: scope.tool_names,
    connectedMcpServerIds: ["mcp_selected"],
    availableBrowserDomains: ["example.com"],
    availableLocalFolderIds: ["folder_selected"],
    isDesktopApp: false,
  });
  const desktopAccess = resolveMissionCapabilityAccess(scope, {
    availableAbilityIds: scope.ability_ids,
    availableToolNames: scope.tool_names,
    connectedMcpServerIds: ["mcp_selected"],
    availableBrowserDomains: ["example.com"],
    availableLocalFolderIds: ["folder_selected"],
    isDesktopApp: true,
  });

  assert.deepEqual(cloudAccess.allowedMcpServerIds, ["mcp_selected"]);
  assert.deepEqual(cloudAccess.browserDomains, ["example.com"]);
  assert.deepEqual(cloudAccess.localFolderIds, []);
  assert.equal(cloudAccess.includeTerminalTools, false);
  assert.deepEqual(desktopAccess.localFolderIds, ["folder_selected"]);
  assert.equal(desktopAccess.includeTerminalTools, true);
});
