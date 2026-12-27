import { createHash, createHmac } from "crypto";
import type {
  BusinessListingRecord,
  ServiceInvocationRecord,
} from "@/lib/firebase/schema";
import { readStoredServiceDefinition } from "@/lib/business-listings/listing-registry";
import { connectorToolName } from "../connector-tool-names";

/**
 * Pure decisions the service runtime makes about stored state. Kept apart
 * from the Firestore module so each rule is unit tested directly.
 */

/**
 * The opaque reference a service sees instead of the Rearvy user id.
 *
 * Keyed by a per-service salt that never leaves Rearvy, so the reference is
 * stable for that service, cannot be linked across services, and — unlike a
 * reference keyed by a secret the service also holds — cannot be tested
 * against a user id the service learned elsewhere.
 */
export function serviceUserRef(userRefSalt: string, userId: string): string {
  return createHmac("sha256", userRefSalt).update(`rearvy-user:${userId}`).digest("hex");
}

/** One record per user per chat tool call, so a retry finds the first attempt. */
export function invocationDocId(userId: string, toolCallId: string): string {
  return createHash("sha256").update(`${userId}\u0000${toolCallId}`).digest("hex");
}

/** A `running` record older than this lost its request; its outcome must be asked for. */
export const RUNNING_STALE_AFTER_MS = 2 * 60_000;

export type InvocationClaim =
  /** Nothing ran yet (or a refusal proved nothing ran): start an attempt. */
  | { action: "start" }
  /** It already succeeded: never run or charge it again. */
  | { action: "completed"; record: ServiceInvocationRecord }
  /** Another request is running it right now. */
  | { action: "in_progress"; record: ServiceInvocationRecord }
  /** Its outcome is unknown or still pending: ask the service before anything else. */
  | { action: "resolve"; record: ServiceInvocationRecord };

export function planInvocationClaim(
  existing: ServiceInvocationRecord | null,
  now = Date.now()
): InvocationClaim {
  if (!existing) return { action: "start" };

  switch (existing.state) {
    case "awaiting_approval":
    case "failed":
      return { action: "start" };
    case "succeeded":
      return { action: "completed", record: existing };
    case "running": {
      const startedAt = Date.parse(existing.updated_at);
      const fresh = Number.isFinite(startedAt) && now - startedAt < RUNNING_STALE_AFTER_MS;
      return fresh ? { action: "in_progress", record: existing } : { action: "resolve", record: existing };
    }
    case "pending_job":
    case "uncertain":
      return { action: "resolve", record: existing };
  }
}

/**
 * Why Rearvy will not call a listing's service right now, or null when it
 * may. Only a published listing with both credentials, a passing connection
 * check against its current configuration, a healthy runtime record, and a
 * definition that still validates is callable.
 */
export function serviceRuntimeBlocker(
  record: Pick<BusinessListingRecord, "status" | "integration"> & {
    service?: BusinessListingRecord["service"];
  }
): string | null {
  // `unlisted` services run too, but only for their audience: callers that act
  // for a person also check `serviceAudienceAllows` (service-audience.ts).
  if (record.status !== "published" && record.status !== "unlisted") {
    return "This service is not published.";
  }
  const service = record.service;
  if (!service) return "This listing is not a registered service.";
  const integration = record.integration;
  if (!integration?.api_key_enc || !integration.signing_secret_enc) {
    return "This service has no stored credentials.";
  }
  if (!service.user_ref_salt_enc) return "This service has no user reference salt.";
  if (service.connection_check?.status !== "passed") {
    return "This service's connection has not been verified since it last changed.";
  }
  if (service.health && service.health.status !== "ok") {
    return service.health.reason ?? "Rearvy stopped using this service until it is re-checked.";
  }
  if (!readStoredServiceDefinition(service)) return "This service's definition is no longer valid.";
  return null;
}

const SLUG_MAX = 24;

/** A readable, stable connector id for tool names: `acme-docs-a1b2c3`. */
export function serviceConnectorId(listingId: string, name: string): string {
  const slug = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX)
    .replace(/-+$/g, "");
  const suffix = listingId.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 6) || "svc";
  return slug ? `${slug}-${suffix}` : `service-${suffix}`;
}

/** Model providers reject function names longer than this. */
export const MAX_TOOL_NAME_LENGTH = 64;

/**
 * The model-facing name of one service tool, in the connector `ext_`
 * namespace (so the public API's allowlist excludes it by construction).
 * Long names are shortened deterministically with a hash, never truncated
 * into a collision.
 */
export function serviceToolName(connectorId: string, toolId: string): string {
  const name = connectorToolName(connectorId, toolId);
  if (name.length <= MAX_TOOL_NAME_LENGTH) return name;
  const hash = createHash("sha256").update(`${connectorId}\u0000${toolId}`).digest("hex").slice(0, 8);
  return `${name.slice(0, MAX_TOOL_NAME_LENGTH - hash.length - 1)}_${hash}`;
}

/** The one status tool shared by every service, for jobs and uncertain calls. */
export const SERVICE_STATUS_TOOL_NAME = "ext_service_job_status";

function hostOf(value: string) {
  try {
    return new URL(value).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

/**
 * An account-linking page must live on the service's own site — the host of
 * its listing URL or of its endpoint, or a subdomain of either — so a link
 * start can never send a user to a lookalike page to sign in.
 */
export function linkUrlBelongsToService(linkUrl: string, serviceUrls: readonly string[]): boolean {
  const linkHost = hostOf(linkUrl);
  if (!linkHost || !linkUrl.startsWith("https://")) return false;
  return serviceUrls
    .map(hostOf)
    .filter((host): host is string => Boolean(host))
    .some((host) => linkHost === host || linkHost.endsWith(`.${host}`));
}
