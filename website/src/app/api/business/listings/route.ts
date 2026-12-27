import { randomBytes } from "crypto";
import { NextResponse, type NextRequest } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS, type BusinessListingRecord } from "@/lib/firebase/schema";
import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { createServerLogger } from "@/lib/server-logger";
import { writeAuditEvent } from "@/lib/audit/writer";
import { requireConnectorPublisher } from "@/lib/rearvy-connectors/publisher-auth";
import { encryptSecret } from "@/lib/rearvy-connectors/installation-store";
import {
  buildListingRecord,
  businessListingInputSchema,
  publicListingRecord,
  resolveApiKeyAction,
  resolveSigningSecretAction,
  validateServiceCredentialInput,
  type ListingServiceStorage,
} from "@/lib/business-listings/listing-registry";

export const runtime = "nodejs";

const log = createServerLogger("BusinessListingsApi");

const MAX_LISTINGS_PER_PUBLISHER = 100;

function timestampSortValue(value: unknown) {
  if (typeof value === "string" || typeof value === "number" || value instanceof Date) {
    const time = new Date(value).getTime();
    return Number.isFinite(time) ? time : 0;
  }
  return 0;
}

export async function GET(request: NextRequest) {
  try {
    const authorization = await requireConnectorPublisher(request);
    if (authorization.error) return authorization.error;
    const { user } = authorization;

    const snapshot = await adminDb
      .collection(COLLECTIONS.BUSINESS_LISTINGS)
      .where("owner_user_id", "==", user.uid)
      .limit(MAX_LISTINGS_PER_PUBLISHER)
      .get();

    const listings = snapshot.docs
      .map((doc) =>
        publicListingRecord(doc.id, doc.data() as Omit<BusinessListingRecord, "id">)
      )
      .sort(
        (left, right) =>
          timestampSortValue(right.updated_at) - timestampSortValue(left.updated_at)
      );

    return NextResponse.json({ listings });
  } catch (error) {
    log.error("Unable to list business listings:", error);
    return NextResponse.json({ error: "Unable to load listings." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const authorization = await requireConnectorPublisher(request);
    if (authorization.error) return authorization.error;
    const { user } = authorization;

    const body = await readJsonRecord(request);
    const parsed = businessListingInputSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "This listing is incomplete.",
          details: parsed.error.issues.map((issue) => issue.message),
        },
        { status: 400 }
      );
    }

    const existing = await adminDb
      .collection(COLLECTIONS.BUSINESS_LISTINGS)
      .where("owner_user_id", "==", user.uid)
      .count()
      .get();
    if (existing.data().count >= MAX_LISTINGS_PER_PUBLISHER) {
      return NextResponse.json(
        {
          error: `A business can list up to ${MAX_LISTINGS_PER_PUBLISHER} apps, websites, or tools.`,
        },
        { status: 409 }
      );
    }

    const credentialErrors = validateServiceCredentialInput(parsed.data);
    if (credentialErrors.length > 0) {
      return NextResponse.json(
        { error: "The service credentials are not usable.", details: credentialErrors },
        { status: 400 }
      );
    }

    // The key is encrypted at rest exactly like a connector's OAuth secret and
    // is never read back out through any route.
    const keyAction = resolveApiKeyAction(parsed.data);
    const apiKeySecret =
      keyAction.action === "replace" ? encryptSecret(keyAction.value) : null;

    // A service also gets its signing secret encrypted, and a salt — generated
    // here once and never shared — that keeps each user's reference opaque.
    let serviceStorage: ListingServiceStorage = {};
    if (parsed.data.service) {
      const signingAction = resolveSigningSecretAction(parsed.data);
      serviceStorage = {
        signingSecret:
          signingAction.action === "replace" ? encryptSecret(signingAction.value) : null,
        userRefSalt: encryptSecret(randomBytes(32).toString("hex")),
      };
    }

    const record = buildListingRecord(user.uid, parsed.data, apiKeySecret, serviceStorage);
    const created = await adminDb.collection(COLLECTIONS.BUSINESS_LISTINGS).add(record);

    await writeAuditEvent({
      userId: user.uid,
      category: "connector_publisher",
      action: "business_listing_created",
      resourceId: created.id,
      metadata: {
        name: record.name,
        kind: record.kind,
        pricingModel: record.pricing_model,
        hasEndpoint: Boolean(record.integration),
        hasApiKey: Boolean(apiKeySecret),
        hasService: Boolean(record.service),
        serviceTools: parsed.data.service?.definition.tools.length ?? 0,
      },
      severity: "low",
    });

    return NextResponse.json(publicListingRecord(created.id, record), { status: 201 });
  } catch (error) {
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    log.error("Unable to create business listing:", error);
    return NextResponse.json({ error: "Unable to create listing." }, { status: 500 });
  }
}
