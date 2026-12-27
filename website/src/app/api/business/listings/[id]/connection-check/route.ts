import { NextResponse, type NextRequest } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import {
  COLLECTIONS,
  type BusinessListingConnectionCheck,
  type BusinessListingRecord,
} from "@/lib/firebase/schema";
import { createServerLogger } from "@/lib/server-logger";
import { writeAuditEvent } from "@/lib/audit/writer";
import { requireConnectorPublisher } from "@/lib/rearvy-connectors/publisher-auth";
import {
  publicListingRecord,
  readStoredServiceDefinition,
  serviceConfigSnapshot,
} from "@/lib/business-listings/listing-registry";
import {
  checkPublicApiRateLimit,
  publicApiRateLimitHeaders,
} from "@/lib/developer/public-api-rate-limit";
import { resolveServiceTarget } from "@/lib/rearvy-connectors/services/service-client";
import {
  CONNECTION_CHECK_USER_ID,
  runServiceConnectionCheck,
} from "@/lib/rearvy-connectors/services/service-connection-check";
import { serviceUserRef, serviceConnectorId } from "@/lib/rearvy-connectors/services/service-runtime-state";
import {
  decryptServiceSecrets,
  invalidateCallableServicesCache,
  serviceEndpointConfig,
} from "@/lib/rearvy-connectors/services/service-store";

export const runtime = "nodejs";

const log = createServerLogger("BusinessListingConnectionCheckApi");

const CONFIG_CHANGED = "CONFIG_CHANGED";

/**
 * Runs Rearvy's live check against a service listing's endpoint and records
 * the result. A service cannot be submitted for review, and a published one
 * is not called, until the check passes against its current configuration.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authorization = await requireConnectorPublisher(request);
    if (authorization.error) return authorization.error;
    const { user } = authorization;

    // Each check sends a few dozen signed requests to a host the publisher
    // chose, so checks are rate limited like public API writes.
    const rateLimit = await checkPublicApiRateLimit(`service-connection-check:${user.uid}`, "write");
    if (!rateLimit.success) {
      return NextResponse.json(
        { error: `Too many connection checks. Try again in ${rateLimit.retryAfterSeconds}s.` },
        { status: 429, headers: publicApiRateLimitHeaders(rateLimit) }
      );
    }

    const { id } = await params;
    const ref = adminDb.collection(COLLECTIONS.BUSINESS_LISTINGS).doc(id);
    const snapshot = await ref.get();
    if (!snapshot.exists) {
      return NextResponse.json({ error: "This listing no longer exists." }, { status: 404 });
    }
    const data = snapshot.data() as Omit<BusinessListingRecord, "id">;
    if (data.owner_user_id !== user.uid) {
      return NextResponse.json({ error: "This listing belongs to another business." }, { status: 403 });
    }
    if (!data.service) {
      return NextResponse.json(
        { error: "Only a service set up with the setup prompt can be checked." },
        { status: 400 }
      );
    }

    const definition = readStoredServiceDefinition(data.service);
    if (!definition) {
      return NextResponse.json(
        { error: "The stored service definition is no longer valid. Paste an updated setup result." },
        { status: 409 }
      );
    }
    const secrets = decryptServiceSecrets(data);
    if (!secrets) {
      return NextResponse.json(
        { error: "Save the service's API key and signing secret before checking the connection." },
        { status: 409 }
      );
    }

    const configBefore = serviceConfigSnapshot(data);
    const startedAt = new Date().toISOString();
    const loaded = { id, connectorId: serviceConnectorId(id, data.name), record: data, definition };
    const resolved = await resolveServiceTarget(serviceEndpointConfig(loaded, secrets));

    const report = resolved.ok
      ? await runServiceConnectionCheck({
          target: resolved.target,
          definition,
          checkUserRef: serviceUserRef(secrets.userRefSalt, CONNECTION_CHECK_USER_ID),
        })
      : {
          status: "failed" as const,
          errors: [resolved.failure.serviceMessage ?? resolved.failure.message],
          warnings: [],
          latencyMs: null,
        };

    const check: BusinessListingConnectionCheck = {
      status: report.status,
      checked_at: startedAt,
      errors: report.errors.slice(0, 30),
      warnings: report.warnings.slice(0, 30),
      latency_ms: report.latencyMs,
    };

    const stored = await adminDb.runTransaction(async (transaction) => {
      const current = await transaction.get(ref);
      if (!current.exists) throw new Error(CONFIG_CHANGED);
      const currentData = current.data() as Omit<BusinessListingRecord, "id">;
      // A check vouches only for the configuration it ran against. If the owner
      // saved changes meanwhile, this result says nothing about them.
      if (
        currentData.owner_user_id !== user.uid ||
        !currentData.service ||
        serviceConfigSnapshot(currentData) !== configBefore
      ) {
        throw new Error(CONFIG_CHANGED);
      }

      const health =
        report.status === "passed"
          ? { status: "ok" as const, reason: null, updated_at: startedAt }
          : currentData.service.health ?? null;
      transaction.update(ref, {
        "service.connection_check": check,
        "service.health": health,
      });
      return {
        ...currentData,
        service: { ...currentData.service, connection_check: check, health },
      } as Omit<BusinessListingRecord, "id">;
    });

    invalidateCallableServicesCache();

    await writeAuditEvent({
      userId: user.uid,
      category: "connector_publisher",
      action: "business_listing_connection_checked",
      resourceId: id,
      metadata: {
        status: check.status,
        errors: check.errors.length,
        warnings: check.warnings.length,
        latencyMs: check.latency_ms,
      },
      severity: check.status === "passed" ? "low" : "medium",
    });

    return NextResponse.json({ listing: publicListingRecord(id, stored), check });
  } catch (error) {
    if (error instanceof Error && error.message === CONFIG_CHANGED) {
      return NextResponse.json(
        { error: "The listing changed while it was being checked. Run the check again." },
        { status: 409 }
      );
    }
    log.error("Unable to check a service connection:", error);
    return NextResponse.json({ error: "Unable to check the connection." }, { status: 500 });
  }
}
