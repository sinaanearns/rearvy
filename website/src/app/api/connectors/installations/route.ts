import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { createServerLogger } from "@/lib/server-logger";
import { writeAuditEvent } from "@/lib/audit/writer";
import {
  listUserInstallations,
  loadConnectorDefinition,
  evaluateConnectorHealth,
  toPublicInstallation,
} from "@/lib/rearvy-connectors/installation-store";

export const runtime = "nodejs";

const log = createServerLogger("ConnectorInstallationsApi");

/**
 * Lists the connectors this user has installed, enriched with the manifest
 * details the UI needs to name and brand each one. Tokens never leave the
 * server — `toPublicInstallation` strips every credential field.
 */
export async function GET(request: NextRequest) {
  try {
    const { user, error } = await requireAuth(request);
    if (error) return error;

    const installations = await listUserInstallations(user.uid);
    const definitionCache = new Map<
      string,
      Awaited<ReturnType<typeof loadConnectorDefinition>>
    >();

    const enriched = await Promise.all(
      installations.map(async (installation) => {
        if (!definitionCache.has(installation.connector_definition_id)) {
          definitionCache.set(
            installation.connector_definition_id,
            await loadConnectorDefinition(installation.connector_definition_id)
          );
        }

        const definition = definitionCache.get(installation.connector_definition_id) ?? null;

        return {
          ...toPublicInstallation(installation),
          health: evaluateConnectorHealth(
            installation,
            definition?.manifest.runtime?.oauth.scopes ?? []
          ),
          connector: definition
            ? {
                display_name: definition.manifest.displayName,
                description: definition.manifest.description,
                publisher: definition.manifest.publisher,
                lifecycle_status: definition.record.lifecycle_status,
                branding: definition.manifest.runtime?.branding ?? {},
                capabilities: definition.manifest.capabilities.map((capability) => ({
                  id: capability.id,
                  name: capability.name,
                  description: capability.description,
                  risk: capability.risk,
                  approval_required: capability.approvalRequired,
                })),
              }
            : null,
        };
      })
    );

    return NextResponse.json({ installations: enriched });
  } catch (error) {
    log.error("Unable to list connector installations:", error);
    return NextResponse.json(
      { error: "Unable to load installed connectors." },
      { status: 500 }
    );
  }
}

/**
 * Disconnects a connector. The record is kept with `status: "revoked"` and its
 * tokens cleared: `getConnectorTools` only reads `active` installations, so the
 * tools disappear from the next chat turn, while the install history survives
 * for audit.
 */
export async function DELETE(request: NextRequest) {
  try {
    const { user, error } = await requireAuth(request);
    if (error) return error;

    const installationId = request.nextUrl.searchParams.get("installation_id");
    if (!installationId) {
      return NextResponse.json({ error: "installation_id is required." }, { status: 400 });
    }

    const ref = adminDb.collection(COLLECTIONS.CONNECTOR_INSTALLATIONS).doc(installationId);
    const doc = await ref.get();
    if (!doc.exists || doc.data()?.user_id !== user.uid) {
      return NextResponse.json({ error: "Connector installation not found." }, { status: 404 });
    }

    await ref.update({
      status: "revoked",
      access_token_enc: "",
      refresh_token_enc: null,
      refresh_token_iv: null,
      token_iv: "",
      token_expires_at: null,
      updated_at: new Date().toISOString(),
    });

    void writeAuditEvent({
      userId: user.uid,
      category: "connector",
      action: "connector.disconnected",
      resourceId: String(doc.data()?.connector_id ?? installationId),
      severity: "medium",
      metadata: { installation_id: installationId },
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    log.error("Unable to disconnect a connector:", error);
    return NextResponse.json({ error: "Unable to disconnect the connector." }, { status: 500 });
  }
}
