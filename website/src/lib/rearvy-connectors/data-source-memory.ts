import { createHash } from "crypto";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS, type BusinessKnowledgeNode } from "@/lib/firebase/schema";
import type { ConnectorCapability, ConnectorManifest } from "./manifest";
import { connectorToolName } from "./connector-tool-names";
import { isMissingFirestoreIndexError } from "@/lib/assistant-alerts-resilience";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("ConnectorDataSources");
let reportedMissingIndex = false;

/**
 * Runs a query that needs a composite index, falling back to one that does
 * not while that index is still being deployed. Without this, shipping the
 * code before `firebase deploy --only firestore:indexes` would make every
 * lookup fail — and callers treat a failed lookup as "no records".
 */
export async function queryWithIndexFallback<T>(
  indexed: () => Promise<T>,
  fallback: () => Promise<T>,
  onFallback?: () => void
): Promise<T> {
  try {
    return await indexed();
  } catch (error) {
    if (!isMissingFirestoreIndexError(error)) throw error;
    onFallback?.();
    return fallback();
  }
}

export const CONNECTOR_DATA_SOURCES_KEY = "__rearvy_data_sources" as const;

export type ConnectorDataSourceReference = {
  connectorId: string;
  connectorVersion: string;
  installationId: string;
  capabilityId: string;
  entityType: string;
  externalId: string;
  label: string;
  sourceOfTruth: boolean;
  recordUpdatedAt: string | null;
  lastSeenAt: string;
};

type ExtractInput = {
  manifest: ConnectorManifest;
  capability: ConnectorCapability;
  installationId: string;
  output: Record<string, unknown>;
};

function pathSegments(path: string) {
  return path.match(/[^.[\]]+|\[(\d+)\]/g) ?? [];
}

function readPath(value: unknown, path: string | undefined): unknown {
  if (!path) return value;
  let current: unknown = value;
  for (const rawSegment of pathSegments(path)) {
    const segment = rawSegment.startsWith("[")
      ? rawSegment.slice(1, -1)
      : rawSegment;
    if (segment === "__proto__" || segment === "constructor" || segment === "prototype") {
      return undefined;
    }
    if (!current || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

function readIdentifier(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim().slice(0, 200);
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function readDate(value: unknown): string | null {
  const candidate = readIdentifier(value);
  if (!candidate) return null;
  const timestamp = new Date(candidate).getTime();
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

function nodeTypeForEntity(entityType: string): BusinessKnowledgeNode["type"] {
  const normalized = entityType.toLowerCase();
  if (["customer", "contact", "lead", "account", "company"].includes(normalized)) return "Customer";
  if (["order", "invoice", "deal", "transaction"].includes(normalized)) return "Order";
  if (["product", "sku", "item"].includes(normalized)) return "Product";
  if (["employee", "user", "member"].includes(normalized)) return "Employee";
  if (["inventory", "stock", "warehouse"].includes(normalized)) return "Inventory";
  if (["marketing", "campaign"].includes(normalized)) return "Marketing";
  if (["finance", "payment", "expense"].includes(normalized)) return "Finance";
  if (["support", "ticket", "case"].includes(normalized)) return "Support";
  return "Document";
}

function sourceDocumentId(userId: string, reference: ConnectorDataSourceReference) {
  const digest = createHash("sha256")
    .update(
      [
        userId,
        reference.connectorId,
        reference.installationId,
        reference.entityType,
        reference.externalId,
      ].join("\u001f")
    )
    .digest("hex");
  return `connector_source_${digest}`;
}

/**
 * Extracts bounded source pointers from a connector response. This intentionally
 * does not retain the returned customer fields: the connector remains the
 * source of truth and Rearvy only remembers how to find the record again.
 */
export function extractConnectorDataReferences(input: ExtractInput): ConnectorDataSourceReference[] {
  const mapping = input.capability.dataReference;
  if (!mapping) return [];

  const collection = mapping.itemsPath ? readPath(input.output, mapping.itemsPath) : input.output;
  const items = Array.isArray(collection) ? collection : [collection];
  const seen = new Set<string>();
  const lastSeenAt = new Date().toISOString();
  const references: ConnectorDataSourceReference[] = [];

  for (const item of items.slice(0, 100)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const externalId = readIdentifier(readPath(item, mapping.idPath));
    if (!externalId || seen.has(externalId)) continue;
    seen.add(externalId);

    const label =
      readIdentifier(readPath(item, mapping.labelPath)) ??
      `${input.manifest.displayName} ${mapping.entityType} ${externalId}`;
    references.push({
      connectorId: input.manifest.id,
      connectorVersion: input.manifest.version,
      installationId: input.installationId,
      capabilityId: input.capability.id,
      entityType: mapping.entityType,
      externalId,
      label,
      sourceOfTruth: mapping.sourceOfTruth,
      recordUpdatedAt: readDate(readPath(item, mapping.updatedAtPath)),
      lastSeenAt,
    });
  }

  return references;
}

export function sourceReferenceForModel(reference: ConnectorDataSourceReference) {
  return {
    entity_type: reference.entityType,
    external_id: reference.externalId,
    label: reference.label,
    connector_id: reference.connectorId,
    connector_version: reference.connectorVersion,
    capability_id: reference.capabilityId,
    source_of_truth: reference.sourceOfTruth,
    record_updated_at: reference.recordUpdatedAt,
    last_seen_at: reference.lastSeenAt,
    refresh_tool: connectorToolName(reference.connectorId, reference.capabilityId),
  };
}

export async function rememberConnectorDataReferences(
  userId: string,
  references: ConnectorDataSourceReference[]
) {
  if (references.length === 0) return;

  try {
    const batch = adminDb.batch();
    for (const reference of references) {
      const ref = adminDb
        .collection(COLLECTIONS.BUSINESS_KNOWLEDGE_NODES)
        .doc(sourceDocumentId(userId, reference));
      batch.set(
        ref,
        {
          user_id: userId,
          type: nodeTypeForEntity(reference.entityType),
          label: reference.label,
          properties: {
            source_ref_type: "connector_record",
            source_system: "connector",
            connector_id: reference.connectorId,
            connector_version: reference.connectorVersion,
            installation_id: reference.installationId,
            capability_id: reference.capabilityId,
            entity_type: reference.entityType,
            external_id: reference.externalId,
            source_of_truth: reference.sourceOfTruth,
            record_updated_at: reference.recordUpdatedAt,
            last_seen_at: reference.lastSeenAt,
          },
          updated_at: reference.lastSeenAt,
          created_at: reference.lastSeenAt,
        },
        { merge: true }
      );
    }
    await batch.commit();
  } catch {
    // Source remembering is an enrichment. A Firestore outage must not turn a
    // successful CRM read into a failed customer-facing action.
  }
}

export type StoredConnectorDataSource = ConnectorDataSourceReference & {
  nodeId: string;
};

export async function findConnectorDataReferences(
  userId: string,
  options: {
    query: string;
    entityType?: string | null;
    limit?: number;
    allowedInstallationIds?: string[] | null;
    preferredInstallationId?: string | null;
  }
): Promise<StoredConnectorDataSource[]> {
  const query = options.query.trim().toLowerCase();
  if (!query) return [];

  try {
    // Filter and order in the query, not after it. An unordered limit returns
    // documents in ID order — connector node IDs are hashes, and other graph
    // nodes share the collection — so a user with more than a few hundred
    // nodes would silently lose records they saw moments ago.
    const nodes = adminDb.collection(COLLECTIONS.BUSINESS_KNOWLEDGE_NODES);
    const snapshot = await queryWithIndexFallback(
      () =>
        nodes
          .where("user_id", "==", userId)
          .where("properties.source_ref_type", "==", "connector_record")
          .orderBy("updated_at", "desc")
          .limit(500)
          .get(),
      // The pre-index scan: unordered, so it can miss records, but it works.
      () => nodes.where("user_id", "==", userId).limit(500).get(),
      () => {
        if (reportedMissingIndex) return;
        reportedMissingIndex = true;
        log.warn(
          "The business_knowledge_nodes connector-source index is not deployed; using the unordered fallback. Run: firebase deploy --only firestore:indexes"
        );
      }
    );
    const allowed = Array.isArray(options.allowedInstallationIds)
      ? new Set(options.allowedInstallationIds)
      : null;
    const requestedEntity = options.entityType?.trim().toLowerCase() || null;
    const queryTokens = new Set(query.split(/\s+/).filter(Boolean));

    return snapshot.docs
      .map((doc) => {
        const data = doc.data() as Partial<BusinessKnowledgeNode>;
        const properties = data.properties ?? {};
        if (properties.source_ref_type !== "connector_record") return null;
        const connectorId = readIdentifier(properties.connector_id);
        const connectorVersion = readIdentifier(properties.connector_version);
        const installationId = readIdentifier(properties.installation_id);
        const capabilityId = readIdentifier(properties.capability_id);
        const entityType = readIdentifier(properties.entity_type);
        const externalId = readIdentifier(properties.external_id);
        const label = readIdentifier(data.label);
        const lastSeenAt = readIdentifier(properties.last_seen_at);
        if (!connectorId || !connectorVersion || !installationId || !capabilityId || !entityType || !externalId || !label || !lastSeenAt) {
          return null;
        }
        if (allowed && !allowed.has(installationId)) return null;
        if (requestedEntity && entityType.toLowerCase() !== requestedEntity) return null;

        const haystack = `${label} ${externalId} ${entityType} ${connectorId}`.toLowerCase();
        if (!haystack.includes(query) && ![...queryTokens].every((token) => haystack.includes(token))) {
          return null;
        }

        return {
          nodeId: doc.id,
          connectorId,
          connectorVersion,
          installationId,
          capabilityId,
          entityType,
          externalId,
          label,
          sourceOfTruth: properties.source_of_truth === true,
          recordUpdatedAt: readDate(properties.record_updated_at),
          lastSeenAt,
        } satisfies StoredConnectorDataSource;
      })
      .filter((reference): reference is StoredConnectorDataSource => reference !== null)
      .sort((left, right) => {
        if (options.preferredInstallationId) {
          const leftPreferred = left.installationId === options.preferredInstallationId;
          const rightPreferred = right.installationId === options.preferredInstallationId;
          if (leftPreferred !== rightPreferred) return rightPreferred ? 1 : -1;
        }
        if (right.sourceOfTruth !== left.sourceOfTruth) return right.sourceOfTruth ? 1 : -1;
        return right.lastSeenAt.localeCompare(left.lastSeenAt) || left.nodeId.localeCompare(right.nodeId);
      })
      .slice(0, Math.min(Math.max(options.limit ?? 5, 1), 20));
  } catch {
    return [];
  }
}
