/**
 * Provenance for a tool result that came from a third-party platform connected
 * through the Rearvy connector programme.
 *
 * This module is the single source of truth for the shape, and it is
 * deliberately dependency-free so both the server (`lib/rearvy-connectors/
 * connector-tools.ts`, which writes the block) and client components (which
 * render it) can import it.
 */

export const CONNECTOR_ATTRIBUTION_KEY = "__rearvy_source" as const;

export type ConnectorAttributionRisk = "read" | "write" | "publish" | "destructive";

export type ConnectorAttribution = {
  connector_id: string;
  display_name: string;
  publisher: string;
  capability_id: string;
  capability_name: string;
  risk: ConnectorAttributionRisk;
  icon_url: string | null;
  accent_color: string | null;
  homepage_url: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function readOptionalString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function readRisk(value: unknown): ConnectorAttributionRisk {
  return value === "write" || value === "publish" || value === "destructive"
    ? value
    : "read";
}

/**
 * Only an https icon or homepage is honoured. The URL is publisher-authored and
 * about to become an `<img src>` or a link, so a `javascript:` or `data:` value
 * is dropped rather than rendered.
 */
function readSafeUrl(value: unknown): string | null {
  const raw = readOptionalString(value);
  if (!raw) return null;

  try {
    return new URL(raw).protocol === "https:" ? raw : null;
  } catch {
    return null;
  }
}

/**
 * Extracts the provenance block from a tool result, or null if the result did
 * not come from a connector. A payload missing the connector's identity is
 * treated as unattributed rather than partially credited.
 */
export function readConnectorAttribution(output: unknown): ConnectorAttribution | null {
  if (!isRecord(output)) return null;

  const raw = output[CONNECTOR_ATTRIBUTION_KEY];
  if (!isRecord(raw)) return null;

  const connectorId = readString(raw.connector_id);
  const displayName = readString(raw.display_name);
  if (!connectorId || !displayName) return null;

  return {
    connector_id: connectorId,
    display_name: displayName,
    publisher: readString(raw.publisher),
    capability_id: readString(raw.capability_id),
    capability_name: readString(raw.capability_name),
    risk: readRisk(raw.risk),
    icon_url: readSafeUrl(raw.icon_url),
    accent_color: /^#[0-9a-fA-F]{6}$/.test(readString(raw.accent_color))
      ? readString(raw.accent_color)
      : null,
    homepage_url: readSafeUrl(raw.homepage_url),
  };
}

/** The payload minus its provenance block, for rendering the result body. */
export function stripConnectorAttribution(
  output: Record<string, unknown>
): Record<string, unknown> {
  const { [CONNECTOR_ATTRIBUTION_KEY]: _attribution, ...rest } = output;
  return rest;
}

/** The line shown under an assistant message: "Tool used from XYZ Platform". */
export function connectorAttributionLabel(attribution: ConnectorAttribution): string {
  return `Tool used from ${attribution.display_name}`;
}
