import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { createServerLogger } from "@/lib/server-logger";
import { validateConnectorManifest, type ConnectorManifest } from "./manifest";

const log = createServerLogger("ApprovedAppsCatalog");

export type ApprovedAppCatalogEntry = {
  id: string;
  connector_id: string;
  connector_version: string;
  manifest: ConnectorManifest;
  lifecycle_status: "published";
  reviewed_at: string | null;
};

function readReviewedAt(value: unknown) {
  return typeof value === "string" && value.trim() ? value : null;
}

/**
 * The one server-side source for user-visible third-party Apps. It deliberately
 * reads only catalog-visible, admin-published connector versions and parses
 * every stored manifest again before it leaves the server.
 */
export async function listApprovedAppCatalog(): Promise<ApprovedAppCatalogEntry[]> {
  const snapshot = await adminDb
    .collection(COLLECTIONS.CONNECTOR_DEFINITIONS)
    .where("lifecycle_status", "==", "published")
    .limit(100)
    .get();

  return snapshot.docs
    .flatMap((doc) => {
      const data = doc.data();
      if (data.visibility !== "catalog") return [];

      const parsed = validateConnectorManifest(data.manifest);
      if (!parsed.success) {
        log.warn("Published connector has an invalid manifest and was omitted from Apps.", {
          definitionId: doc.id,
        });
        return [];
      }

      return [
        {
          id: doc.id,
          connector_id: parsed.data.id,
          connector_version: parsed.data.version,
          manifest: parsed.data,
          lifecycle_status: "published" as const,
          reviewed_at: readReviewedAt(data.reviewed_at),
        },
      ];
    })
    .sort((left, right) => left.manifest.displayName.localeCompare(right.manifest.displayName));
}
