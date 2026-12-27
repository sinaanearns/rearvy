import { randomBytes } from "crypto";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS, type ConnectorDefinitionRecord } from "@/lib/firebase/schema";
import { encryptSecret } from "./installation-store";
import {
  connectorVisibilitySchema,
  createConnectorDefinitionId,
  type ConnectorContractValidation,
} from "./publisher-registry";
import type { ConnectorManifest } from "./manifest";

export type ConnectorDefinitionVisibility = "private" | "catalog";

export type CreateConnectorDefinitionDraftInput = {
  publisherUserId: string;
  manifest: ConnectorManifest;
  visibility: ConnectorDefinitionVisibility;
  oauthClientSecret?: unknown;
  validation: ConnectorContractValidation;
};

export type CreateConnectorDefinitionDraftResult =
  | {
      ok: true;
      id: string;
      record: Omit<ConnectorDefinitionRecord, "id">;
      signingSecretPlaintext: string | null;
    }
  | { ok: false; reason: "already_exists" | "missing_oauth_client_secret" };

/**
 * Creates one versioned connector definition. Both the signed-in publisher
 * route and the one-key public API use this function so they cannot drift on
 * encryption, lifecycle defaults, or version identity.
 */
export async function createConnectorDefinitionDraft(
  input: CreateConnectorDefinitionDraftInput
): Promise<CreateConnectorDefinitionDraftResult> {
  const visibility = connectorVisibilitySchema.safeParse(input.visibility);
  if (!visibility.success) {
    throw new Error("Visibility must be either 'private' or 'catalog'.");
  }

  let oauthClientSecret: { enc: string; iv: string } | null = null;
  let signingSecretPlaintext: string | null = null;
  let signingSecret: { enc: string; iv: string } | null = null;

  if (input.manifest.transport === "webhook") {
    if (typeof input.oauthClientSecret !== "string" || input.oauthClientSecret.trim().length === 0) {
      return { ok: false, reason: "missing_oauth_client_secret" };
    }

    oauthClientSecret = encryptSecret(input.oauthClientSecret.trim());
    // Rearvy generates this secret and returns it once. The publisher uses it
    // to verify every signed tool invocation from Rearvy.
    signingSecretPlaintext = randomBytes(32).toString("hex");
    signingSecret = encryptSecret(signingSecretPlaintext);
  }

  const id = createConnectorDefinitionId(
    input.publisherUserId,
    input.manifest.id,
    input.manifest.version
  );
  const ref = adminDb.collection(COLLECTIONS.CONNECTOR_DEFINITIONS).doc(id);
  const now = new Date().toISOString();
  const record: Omit<ConnectorDefinitionRecord, "id"> = {
    publisher_user_id: input.publisherUserId,
    connector_id: input.manifest.id,
    connector_version: input.manifest.version,
    manifest: input.manifest as unknown as Record<string, unknown>,
    visibility: visibility.data,
    lifecycle_status: "draft",
    contract_validation: {
      passed: true,
      validated_at: input.validation.validated_at,
      errors: [],
    },
    oauth_client_secret_enc: oauthClientSecret?.enc ?? null,
    oauth_client_secret_iv: oauthClientSecret?.iv ?? null,
    signing_secret_enc: signingSecret?.enc ?? null,
    signing_secret_iv: signingSecret?.iv ?? null,
    sandbox_submission: null,
    review_submitted_at: null,
    reviewed_at: null,
    reviewed_by: null,
    review_notes: null,
    created_at: now,
    updated_at: now,
  };

  const created = await adminDb.runTransaction(async (transaction) => {
    const existing = await transaction.get(ref);
    if (existing.exists) return false;
    transaction.create(ref, record);
    return true;
  });

  if (!created) return { ok: false, reason: "already_exists" };

  return {
    ok: true,
    id,
    record,
    signingSecretPlaintext,
  };
}
