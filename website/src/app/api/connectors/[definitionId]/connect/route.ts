import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import {
  connectorRedirectUri,
  createOAuthState,
} from "@/lib/rearvy-connectors/connector-oauth";
import { loadConnectorDefinition } from "@/lib/rearvy-connectors/installation-store";
import { assertPublicHttpsEndpoint } from "@/lib/rearvy-connectors/webhook-executor";

export const runtime = "nodejs";

const log = createServerLogger("ConnectorConnectApi");

function readCapabilityIds(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const ids = value.filter((item): item is string => typeof item === "string");
  return ids.length > 0 ? ids : null;
}

/**
 * Starts an install: returns the publisher's authorisation URL for the browser
 * to follow, carrying a single-use `state` that pins the user, the connector,
 * and the exact capabilities the user consented to.
 *
 * Returns the URL rather than issuing a redirect so the client can show the
 * consent summary first and so the Firebase bearer token is never carried
 * through a cross-origin redirect chain.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ definitionId: string }> }
) {
  try {
    const { user, error } = await requireAuth(request);
    if (error) return error;

    const { definitionId } = await params;
    const body = await readJsonRecord(request);

    const definition = await loadConnectorDefinition(definitionId);
    if (!definition) {
      return NextResponse.json({ error: "Connector not found." }, { status: 404 });
    }
    if (definition.record.lifecycle_status !== "published") {
      return NextResponse.json(
        { error: "This connector is not published and cannot be installed." },
        { status: 403 }
      );
    }

    const { manifest } = definition;
    const runtimeConfig = manifest.runtime;
    if (!runtimeConfig) {
      return NextResponse.json(
        { error: "This connector does not support an authorisation flow." },
        { status: 400 }
      );
    }

    // The authorization URL is publisher-controlled and about to be handed to
    // the user's browser, so it passes the same guard as the tool endpoint.
    const authorizeEndpoint = await assertPublicHttpsEndpoint(
      runtimeConfig.oauth.authorizationUrl
    );
    if (!authorizeEndpoint.ok) {
      return NextResponse.json({ error: authorizeEndpoint.reason }, { status: 400 });
    }

    const availableIds = manifest.capabilities.map((capability) => capability.id);
    const requestedIds = readCapabilityIds(body.granted_capability_ids);
    const grantedCapabilityIds = requestedIds
      ? requestedIds.filter((id) => availableIds.includes(id))
      : availableIds;

    if (grantedCapabilityIds.length === 0) {
      return NextResponse.json(
        { error: "Select at least one capability to install." },
        { status: 400 }
      );
    }

    const redirectUri = connectorRedirectUri(request.nextUrl.origin, definitionId);
    const state = await createOAuthState({
      userId: user.uid,
      connectorDefinitionId: definitionId,
      grantedCapabilityIds,
      redirectUri,
    });

    const authorizeUrl = new URL(authorizeEndpoint.url);
    authorizeUrl.searchParams.set("response_type", "code");
    authorizeUrl.searchParams.set("client_id", runtimeConfig.oauth.clientId);
    authorizeUrl.searchParams.set("redirect_uri", redirectUri);
    authorizeUrl.searchParams.set("state", state);
    if (runtimeConfig.oauth.scopes.length > 0) {
      authorizeUrl.searchParams.set("scope", runtimeConfig.oauth.scopes.join(" "));
    }

    log.info("Starting connector authorisation.", {
      userId: user.uid,
      connectorId: manifest.id,
    });

    return NextResponse.json({
      authorize_url: authorizeUrl.toString(),
      connector: {
        id: manifest.id,
        display_name: manifest.displayName,
        publisher: manifest.publisher,
        version: manifest.version,
      },
      granted_capability_ids: grantedCapabilityIds,
    });
  } catch (error) {
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    log.error("Unable to start connector authorisation:", error);
    return NextResponse.json(
      { error: "Unable to start connector authorisation." },
      { status: 500 }
    );
  }
}
