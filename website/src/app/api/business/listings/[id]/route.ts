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
  buildListingUpdate,
  businessListingInputSchema,
  canSubmitListing,
  listingSubmissionBlockers,
  publicListingRecord,
  resolveApiKeyAction,
  resolveListingStatusAfterEdit,
  resolveSigningSecretAction,
  serviceConnectionConfigChanged,
  validateServiceCredentialInput,
  type EncryptedSecret,
  type ListingServiceStorage,
} from "@/lib/business-listings/listing-registry";

export const runtime = "nodejs";

const log = createServerLogger("BusinessListingApi");

const LISTING_NOT_FOUND = "LISTING_NOT_FOUND";
const LISTING_FORBIDDEN = "LISTING_FORBIDDEN";
const LISTING_NOT_SUBMITTABLE = "LISTING_NOT_SUBMITTABLE";

/** Carries the readiness blockers out of the submit transaction. */
class ListingNotReadyError extends Error {
  constructor(readonly blockers: string[]) {
    super("LISTING_NOT_READY");
  }
}

function errorResponse(error: unknown) {
  if (error instanceof ListingNotReadyError) {
    return NextResponse.json(
      {
        error: "This service is not ready for review yet.",
        details: error.blockers,
      },
      { status: 409 }
    );
  }
  if (!(error instanceof Error)) return null;
  if (error.message === LISTING_NOT_FOUND) {
    return NextResponse.json({ error: "This listing no longer exists." }, { status: 404 });
  }
  if (error.message === LISTING_FORBIDDEN) {
    return NextResponse.json({ error: "This listing belongs to another business." }, { status: 403 });
  }
  if (error.message === LISTING_NOT_SUBMITTABLE) {
    return NextResponse.json(
      { error: "This listing has already been submitted for review." },
      { status: 409 }
    );
  }
  return null;
}

function storedSecret(enc: string | null | undefined, iv: string | null | undefined): EncryptedSecret | null {
  return enc && iv ? { enc, iv } : null;
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authorization = await requireConnectorPublisher(request);
    if (authorization.error) return authorization.error;
    const { user } = authorization;

    const { id } = await params;
    const body = await readJsonRecord(request);
    const ref = adminDb.collection(COLLECTIONS.BUSINESS_LISTINGS).doc(id);

    // A bare `{ action: "submit" }` hands the listing to review; anything else
    // is a full edit and is validated as a whole listing.
    if (body.action === "submit") {
      const updated = await adminDb.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(ref);
        if (!snapshot.exists) throw new Error(LISTING_NOT_FOUND);
        const data = snapshot.data() as Omit<BusinessListingRecord, "id">;
        if (data.owner_user_id !== user.uid) throw new Error(LISTING_FORBIDDEN);
        if (!canSubmitListing(data.status)) throw new Error(LISTING_NOT_SUBMITTABLE);

        // A service reaches review only with every business decision made and a
        // passing connection check against its current configuration.
        const blockers = listingSubmissionBlockers(data);
        if (blockers.length > 0) throw new ListingNotReadyError(blockers);

        const now = new Date().toISOString();
        transaction.update(ref, { status: "submitted", updated_at: now });
        return { ...data, status: "submitted" as const, updated_at: now };
      });

      await writeAuditEvent({
        userId: user.uid,
        category: "connector_publisher",
        action: "business_listing_submitted",
        resourceId: id,
        metadata: { name: updated.name, kind: updated.kind },
        severity: "low",
      });

      return NextResponse.json(publicListingRecord(id, updated));
    }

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

    const credentialErrors = validateServiceCredentialInput(parsed.data);
    if (credentialErrors.length > 0) {
      return NextResponse.json(
        { error: "The service credentials are not usable.", details: credentialErrors },
        { status: 400 }
      );
    }

    // Encrypt outside the transaction: it is pure CPU work and a transaction
    // may run its body more than once.
    const keyAction = resolveApiKeyAction(parsed.data);
    const replacementKey =
      keyAction.action === "replace" ? encryptSecret(keyAction.value) : null;
    const signingAction = resolveSigningSecretAction(parsed.data);
    const replacementSigningSecret =
      parsed.data.service && signingAction.action === "replace"
        ? encryptSecret(signingAction.value)
        : null;
    // Used only if this listing has never had a service before.
    const freshUserRefSalt = parsed.data.service
      ? encryptSecret(randomBytes(32).toString("hex"))
      : null;

    let connectionCheckCleared = false;
    const updated = await adminDb.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) throw new Error(LISTING_NOT_FOUND);
      const data = snapshot.data() as Omit<BusinessListingRecord, "id">;
      if (data.owner_user_id !== user.uid) throw new Error(LISTING_FORBIDDEN);

      // An edit that leaves the key field untouched must not wipe the stored
      // credential, so the existing ciphertext is carried forward.
      let apiKeySecret: EncryptedSecret | null = replacementKey;
      if (keyAction.action === "keep") {
        apiKeySecret = storedSecret(data.integration?.api_key_enc, data.integration?.api_key_iv);
      }

      let serviceStorage: ListingServiceStorage = {};
      if (parsed.data.service) {
        const currentService = data.service ?? null;
        serviceStorage = {
          signingSecret:
            signingAction.action === "keep"
              ? storedSecret(data.integration?.signing_secret_enc, data.integration?.signing_secret_iv)
              : replacementSigningSecret,
          // The salt is never regenerated: a new one would silently hand every
          // user's plans and credits at this service to a stranger reference.
          userRefSalt:
            storedSecret(currentService?.user_ref_salt_enc, currentService?.user_ref_salt_iv) ??
            freshUserRefSalt,
          connectionCheck: currentService?.connection_check ?? null,
          health: currentService?.health ?? null,
          importedAt: currentService?.imported_at ?? null,
        };
      }

      // Editing reviewed content returns the listing to draft, so approved
      // text cannot be swapped on the public knowledge surfaces.
      const contentUpdates = buildListingUpdate(parsed.data, apiKeySecret, serviceStorage);

      // A connection check vouches for one exact configuration. Any change to
      // the endpoint, credentials, or declared tools and pricing voids it.
      if (
        contentUpdates.service?.connection_check &&
        serviceConnectionConfigChanged(data, {
          integration: contentUpdates.integration ?? null,
          service: contentUpdates.service,
        })
      ) {
        contentUpdates.service = { ...contentUpdates.service, connection_check: null };
        connectionCheckCleared = true;
      }

      const updates = {
        ...contentUpdates,
        status: resolveListingStatusAfterEdit(data, contentUpdates),
      };
      transaction.update(ref, updates);
      return { ...data, ...updates } as Omit<BusinessListingRecord, "id">;
    });

    await writeAuditEvent({
      userId: user.uid,
      category: "connector_publisher",
      action: "business_listing_updated",
      resourceId: id,
      metadata: {
        name: updated.name,
        pricingModel: updated.pricing_model,
        hasService: Boolean(updated.service),
        connectionCheckCleared,
      },
      severity: "low",
    });

    return NextResponse.json(publicListingRecord(id, updated));
  } catch (error) {
    const known = errorResponse(error);
    if (known) return known;
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    log.error("Unable to update business listing:", error);
    return NextResponse.json({ error: "Unable to update listing." }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authorization = await requireConnectorPublisher(request);
    if (authorization.error) return authorization.error;
    const { user } = authorization;

    const { id } = await params;
    const ref = adminDb.collection(COLLECTIONS.BUSINESS_LISTINGS).doc(id);

    const removed = await adminDb.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) throw new Error(LISTING_NOT_FOUND);
      const data = snapshot.data() as Omit<BusinessListingRecord, "id">;
      if (data.owner_user_id !== user.uid) throw new Error(LISTING_FORBIDDEN);

      transaction.delete(ref);
      return data;
    });

    await writeAuditEvent({
      userId: user.uid,
      category: "connector_publisher",
      action: "business_listing_deleted",
      resourceId: id,
      metadata: { name: removed.name, kind: removed.kind },
      severity: "medium",
    });

    return NextResponse.json({ deleted: true });
  } catch (error) {
    const known = errorResponse(error);
    if (known) return known;
    log.error("Unable to delete business listing:", error);
    return NextResponse.json({ error: "Unable to delete listing." }, { status: 500 });
  }
}
