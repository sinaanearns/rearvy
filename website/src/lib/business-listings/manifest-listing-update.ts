import type { BusinessListingManifestState, BusinessListingRecord } from "@/lib/firebase/schema";
import {
  buildListingUpdate,
  businessListingInputSchema,
  type BusinessListingInput,
  type EncryptedSecret,
} from "./listing-registry";
import {
  deriveListingPricingFromService,
  generateServiceAgentPrompt,
  generateServiceGuide,
} from "./setup-import";
import { serviceDefinitionFromManifest, type ServiceManifest } from "./setup-package";

/**
 * Applies a service manifest to an existing listing. Used when an admin approves
 * a manifest change that is waiting for review on a listing.
 */

type ListingDoc = Omit<BusinessListingRecord, "id">;

/** The dashboard input a manifest corresponds to. Validated with the dashboard's own schema. */
export function listingInputFromManifest(manifest: ServiceManifest): BusinessListingInput {
  const definition = serviceDefinitionFromManifest(manifest);
  return businessListingInputSchema.parse({
    name: manifest.listing.name,
    kind: manifest.listing.kind,
    url: manifest.listing.url,
    category: manifest.listing.category,
    description: manifest.listing.description,
    pricingModel: deriveListingPricingFromService(definition).pricingModel,
    integration: {
      endpointUrl: manifest.connection.endpointUrl,
      authHeader: manifest.connection.authHeader,
      authScheme: manifest.connection.authScheme,
      agentPrompt: generateServiceAgentPrompt(manifest.listing.name, definition),
      guide: generateServiceGuide(definition),
    },
    service: { definition, importedAt: manifest.generatedAt ?? undefined },
  });
}

function secretOf(enc: string | null | undefined, iv: string | null | undefined): EncryptedSecret | null {
  return enc && iv ? { enc, iv } : null;
}

/** The Firestore update that replaces a listing's service with `manifest`, keeping its secrets. */
export function manifestListingUpdate(
  listing: ListingDoc,
  manifest: ServiceManifest,
  source: { url: string; sha256: string },
  nowIso: string
): Record<string, unknown> {
  const integration = listing.integration;
  const update = buildListingUpdate(
    listingInputFromManifest(manifest),
    secretOf(integration?.api_key_enc, integration?.api_key_iv),
    {
      userRefSalt: secretOf(listing.service?.user_ref_salt_enc, listing.service?.user_ref_salt_iv),
      signingSecret: secretOf(integration?.signing_secret_enc, integration?.signing_secret_iv),
      connectionCheck: null,
      health: listing.service?.health ?? null,
      importedAt: nowIso,
    },
    nowIso
  );
  const manifestState: BusinessListingManifestState = {
    url: source.url,
    sha256: source.sha256,
    fetched_at: nowIso,
    last_error: null,
    pending: null,
    pending_sha256: null,
  };
  return { ...update, service: update.service ? { ...update.service, manifest: manifestState } : null };
}
