/**
 * Naming rules for third-party connector tools.
 *
 * Kept dependency-free and separate from `connector-tools.ts` — which pulls in
 * the AI SDK, Firestore, and node crypto — so client components can recognise a
 * connector tool by name without dragging the server runtime into the bundle.
 */

/**
 * Namespace for every third-party connector tool, distinct from the MCP hub's
 * `mcp_` prefix. Two things depend on it: the chat UI renders `ext_` tools with
 * the branded attribution card, and the public API's tool allowlist
 * (`lib/developer/public-api-tool-policy.ts`) is a name allowlist, so `ext_`
 * tools are excluded from `/api/v1/tools/execute` by construction — one
 * developer's key must never drive another developer's connector.
 */
export const CONNECTOR_TOOL_PREFIX = "ext_";

/** Matches the MCP hub's sanitisation so both namespaces behave identically. */
export function sanitizeToolNameSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9_]/g, "_").toLowerCase();
}

export function connectorToolName(connectorId: string, capabilityId: string): string {
  return `${CONNECTOR_TOOL_PREFIX}${sanitizeToolNameSegment(connectorId)}_${sanitizeToolNameSegment(capabilityId)}`;
}

export function isConnectorToolName(toolName: string): boolean {
  return toolName.startsWith(CONNECTOR_TOOL_PREFIX);
}
