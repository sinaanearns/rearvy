import type { NextRequest } from "next/server";

import { writeAuditEvent } from "@/lib/audit/writer";
import { requireRearvyApiKey } from "@/lib/developer/api-auth";
import { PublicApiValidationError } from "@/lib/developer/public-api-contracts";
import {
  publicApiErrorResponse,
  publicApiJson,
  readPublicApiJson,
} from "@/lib/developer/public-api-response";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS, type ConnectorDefinitionRecord } from "@/lib/firebase/schema";
import { createServerLogger } from "@/lib/server-logger";
import { createConnectorDefinitionDraft } from "@/lib/rearvy-connectors/definition-store";
import {
  connectorVisibilitySchema,
  publicConnectorRecord,
  validateConnectorContract,
} from "@/lib/rearvy-connectors/publisher-registry";

export const runtime = "nodejs";

const log = createServerLogger("RearvyApiConnectors");

function timestampSortValue(value: unknown) {
  if (typeof value === "string" || typeof value === "number" || value instanceof Date) {
    const time = new Date(value).getTime();
    return Number.isFinite(time) ? time : 0;
  }
  return 0;
}

/** Lists versioned connector definitions owned by the API-key tenant. */
export async function GET(request: NextRequest) {
  const auth = await requireRearvyApiKey(request, {
    requiredScope: "connectors",
    rateLimitBucket: "read",
  });
  if (auth.error) return auth.error;
  const { apiKey, rateLimit, requestId } = auth;

  try {
    const snapshot = await adminDb
      .collection(COLLECTIONS.CONNECTOR_DEFINITIONS)
      .where("publisher_user_id", "==", apiKey.userId)
      .limit(100)
      .get();
    const data = snapshot.docs
      .map((doc) =>
        publicConnectorRecord(
          doc.id,
          doc.data() as Omit<ConnectorDefinitionRecord, "id">
        )
      )
      .sort(
        (left, right) =>
          timestampSortValue(right.updated_at) - timestampSortValue(left.updated_at)
      );

    return publicApiJson(
      { object: "list", data, next_cursor: null },
      { rateLimit, requestId }
    );
  } catch (error) {
    return publicApiErrorResponse(error, "Failed to list connector definitions.", {
      rateLimit,
      requestId,
      log: (cause) => log.error(`Connector list failed (${requestId}):`, cause),
    });
  }
}

/**
 * Registers one version of an external app using the same single Rearvy API
 * key developers already use for the public API. Registration creates a draft;
 * publication and end-user OAuth installation remain separate safety gates.
 */
export async function POST(request: NextRequest) {
  const auth = await requireRearvyApiKey(request, {
    requiredScope: "connectors",
    rateLimitBucket: "write",
  });
  if (auth.error) return auth.error;
  const { apiKey, rateLimit, requestId } = auth;

  try {
    const body = await readPublicApiJson(request);
    const validation = validateConnectorContract(body.manifest);
    if (!validation.passed || !validation.manifest) {
      throw new PublicApiValidationError(
        "invalid_request",
        "Connector manifest is invalid.",
        validation.errors
      );
    }

    if (validation.manifest.transport !== "webhook") {
      throw new PublicApiValidationError(
        "invalid_request",
        "Public app registration currently supports the webhook transport. Use the signed HTTPS endpoint described in the connector contract."
      );
    }

    const visibilityValue = body.visibility ?? "private";
    const visibility = connectorVisibilitySchema.safeParse(visibilityValue);
    if (!visibility.success) {
      throw new PublicApiValidationError(
        "invalid_request",
        "Visibility must be either 'private' or 'catalog'."
      );
    }

    if (
      typeof body.oauth_client_secret === "string" &&
      body.oauth_client_secret.length > 4_096
    ) {
      throw new PublicApiValidationError(
        "invalid_request",
        "oauth_client_secret cannot exceed 4,096 characters."
      );
    }

    const created = await createConnectorDefinitionDraft({
      publisherUserId: apiKey.userId,
      manifest: validation.manifest,
      visibility: visibility.data,
      oauthClientSecret: body.oauth_client_secret,
      validation,
    });

    if (!created.ok) {
      if (created.reason === "missing_oauth_client_secret") {
        throw new PublicApiValidationError(
          "invalid_request",
          "Webhook connectors must supply oauth_client_secret."
        );
      }

      return publicApiJson(
        {
          error: {
            type: "already_exists",
            message: "This connector version already exists. Publish a new semantic version.",
          },
        },
        { status: 409, rateLimit, requestId }
      );
    }

    await writeAuditEvent({
      userId: apiKey.userId,
      category: "connector_publisher",
      action: "connector_draft_created",
      resourceId: created.id,
      metadata: {
        connectorId: validation.manifest.id,
        version: validation.manifest.version,
        visibility: visibility.data,
        source: "public_api",
      },
      severity: "medium",
    });

    return publicApiJson(
      {
        ...publicConnectorRecord(created.id, created.record),
        ...(created.signingSecretPlaintext
          ? { signing_secret: created.signingSecretPlaintext }
          : {}),
      },
      { status: 201, rateLimit, requestId }
    );
  } catch (error) {
    return publicApiErrorResponse(error, "Failed to register connector.", {
      rateLimit,
      requestId,
      log: (cause) => log.error(`Connector registration failed (${requestId}):`, cause),
    });
  }
}
