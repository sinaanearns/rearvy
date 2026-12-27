import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { createServerLogger } from "@/lib/server-logger";
import { writeAuditEvent } from "@/lib/audit/writer";
import {
  connectorRedirectUri,
  consumeOAuthState,
  exchangeAuthorizationCode,
} from "@/lib/rearvy-connectors/connector-oauth";
import {
  decryptSecret,
  encryptSecret,
  loadConnectorDefinition,
} from "@/lib/rearvy-connectors/installation-store";

export const runtime = "nodejs";

const log = createServerLogger("ConnectorCallbackApi");

function failure(request: NextRequest, reason: string) {
  const target = new URL("/work/marketplace", request.nextUrl.origin);
  target.searchParams.set("connector", "error");
  target.searchParams.set("reason", reason);
  return NextResponse.redirect(target);
}

/**
 * Completes an install: burns the `state`, exchanges the code for a per-user
 * token, and writes the installation with the token encrypted at rest.
 *
 * The capability grant comes from the stored state, never from the callback
 * query string, so a tampered redirect cannot widen what the user agreed to.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ definitionId: string }> }
) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  const { definitionId } = await params;
  const { searchParams } = new URL(request.url);
  const oauthError = searchParams.get("error");
  const code = searchParams.get("code");

  if (oauthError) {
    return failure(request, oauthError.slice(0, 60));
  }
  if (!code) {
    return failure(request, "missing_code");
  }

  const stateVerdict = await consumeOAuthState(searchParams.get("state"), user.uid);
  if (!stateVerdict.ok) {
    log.warn("Rejected a connector callback.", {
      userId: user.uid,
      reason: stateVerdict.reason,
    });
    return failure(request, stateVerdict.reason);
  }

  const state = stateVerdict.state;
  if (state.connector_definition_id !== definitionId) {
    return failure(request, "state_mismatch");
  }

  try {
    const definition = await loadConnectorDefinition(definitionId);
    if (!definition) {
      return failure(request, "connector_unavailable");
    }
    if (definition.record.lifecycle_status !== "published") {
      return failure(request, "connector_unpublished");
    }

    const runtimeConfig = definition.manifest.runtime;
    if (!runtimeConfig) {
      return failure(request, "connector_not_callable");
    }

    const clientSecret = decryptSecret(
      definition.record.oauth_client_secret_enc,
      definition.record.oauth_client_secret_iv
    );
    if (!clientSecret) {
      return failure(request, "connector_missing_secret");
    }

    const tokens = await exchangeAuthorizationCode({
      runtime: runtimeConfig,
      clientSecret,
      code,
      redirectUri: state.redirect_uri || connectorRedirectUri(request.nextUrl.origin, definitionId),
    });

    const accessToken = encryptSecret(tokens.accessToken);
    const refreshToken = tokens.refreshToken ? encryptSecret(tokens.refreshToken) : null;
    const now = new Date().toISOString();

    // One installation per user per connector: re-authorising replaces the old
    // tokens rather than accumulating stale ones.
    const installationId = `${user.uid}_${definitionId}`;
    await adminDb
      .collection(COLLECTIONS.CONNECTOR_INSTALLATIONS)
      .doc(installationId)
      .set(
        {
          user_id: user.uid,
          connector_definition_id: definitionId,
          connector_id: definition.manifest.id,
          connector_version: definition.manifest.version,
          status: "active",
          access_token_enc: accessToken.enc,
          refresh_token_enc: refreshToken?.enc ?? null,
          // A refresh token issued in the same exchange shares the access
          // token's IV only if encrypted together; they are encrypted
          // separately, so the refresh IV is stored alongside it.
          refresh_token_iv: refreshToken?.iv ?? null,
          token_iv: accessToken.iv,
          token_expires_at: tokens.expiresAt,
          granted_scopes: tokens.grantedScopes,
          granted_capability_ids: state.granted_capability_ids,
          external_account_label: tokens.accountLabel,
          last_error: null,
          last_used_at: null,
          created_at: now,
          updated_at: now,
        },
        { merge: true }
      );

    void writeAuditEvent({
      userId: user.uid,
      category: "connector",
      action: "connector.installed",
      resourceId: `${definition.manifest.id}@${definition.manifest.version}`,
      severity: "medium",
      metadata: {
        installation_id: installationId,
        granted_capability_ids: state.granted_capability_ids,
        granted_scopes: tokens.grantedScopes,
      },
    });

    log.info("Connector installed.", { userId: user.uid, connectorId: definition.manifest.id });

    const target = new URL("/work/marketplace", request.nextUrl.origin);
    target.searchParams.set("connector", definition.manifest.id);
    target.searchParams.set("status", "connected");
    return NextResponse.redirect(target);
  } catch (routeError) {
    log.error("Connector callback failed.", routeError);
    return failure(request, "exchange_failed");
  }
}
