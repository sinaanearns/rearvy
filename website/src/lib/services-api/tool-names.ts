/**
 * Public names for registered service tools: `<service>.<tool>`, for example
 * `myaicrm-ab12cd.list_contacts`. The service part is the listing's connector
 * id (a slug of its name plus a suffix from the listing id), so two services
 * with the same name never collide. Renaming a service changes the slug, so
 * apps should look names up with the catalogue rather than hard-code them.
 */

const SERVICE_PART = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** The setup package's tool identifier rule; a tool id may itself contain dots. */
const TOOL_PART = /^[a-z][a-z0-9._-]{0,79}$/;

export function publicServiceToolName(connectorId: string, toolId: string): string {
  return `${connectorId}.${toolId}`;
}

export function parsePublicServiceToolName(
  name: unknown
): { connectorId: string; toolId: string } | null {
  if (typeof name !== "string" || name.length > 160) return null;
  const dot = name.indexOf(".");
  // The service part never contains a dot, so the first dot separates them.
  if (dot <= 0) return null;
  const connectorId = name.slice(0, dot);
  const toolId = name.slice(dot + 1);
  if (!SERVICE_PART.test(connectorId) || !TOOL_PART.test(toolId)) return null;
  return { connectorId, toolId };
}
