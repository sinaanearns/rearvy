import { NextResponse, type NextRequest } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { requireRearvyAdmin } from "@/lib/firebase/admin-authorization";
import { COLLECTIONS, type BusinessListingRecord } from "@/lib/firebase/schema";
import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { createServerLogger } from "@/lib/server-logger";
import { writeAuditEvent } from "@/lib/audit/writer";
import {
  listingSubmissionBlockers,
  publicListingRecord,
} from "@/lib/business-listings/listing-registry";
import { manifestListingUpdate } from "@/lib/business-listings/manifest-listing-update";
import { serviceManifestSchema } from "@/lib/business-listings/setup-package";
import { invalidateCallableServicesCache } from "@/lib/rearvy-connectors/services/service-store";

export const runtime = "nodejs";

const log = createServerLogger("AdminListingReviewApi");

const ACTIONS = ["approve", "reject", "approve_pending_manifest", "reject_pending_manifest"] as const;
type ReviewAction = (typeof ACTIONS)[number];

class ReviewRefused extends Error {
  constructor(
    message: string,
    readonly status: 404 | 409
  ) {
    super(message);
  }
}

/**
 * Rearvy's review of a business listing. Approving a submitted listing
 * publishes it to the public catalogue. For a published service registered
 * from a manifest, a changed manifest waits here until approved, while the
 * reviewed version keeps serving.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { user, error } = await requireRearvyAdmin(request);
    if (error) return error;

    const { id } = await params;
    const body = await readJsonRecord(request);
    const action = ACTIONS.find((candidate): candidate is ReviewAction => candidate === body.action);
    if (!action) {
      return NextResponse.json({ error: "Unsupported listing review action." }, { status: 400 });
    }
    const notes = typeof body.review_notes === "string" ? body.review_notes.trim().slice(0, 4_000) : "";
    if (action.startsWith("reject") && notes.length < 5) {
      return NextResponse.json({ error: "Review notes are required when rejecting." }, { status: 400 });
    }

    const ref = adminDb.collection(COLLECTIONS.BUSINESS_LISTINGS).doc(id);
    const updated = await adminDb.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) throw new ReviewRefused("This listing no longer exists.", 404);
      const data = snapshot.data() as Omit<BusinessListingRecord, "id">;
      const now = new Date().toISOString();
      let updates: Record<string, unknown>;

      switch (action) {
        case "approve": {
          if (data.status !== "submitted") throw new ReviewRefused("Only a submitted listing can be approved.", 409);
          const blockers = listingSubmissionBlockers(data);
          if (blockers.length > 0) throw new ReviewRefused(`Not ready: ${blockers[0]}`, 409);
          updates = { status: "published" };
          break;
        }
        case "reject":
          if (data.status !== "submitted") throw new ReviewRefused("Only a submitted listing can be rejected.", 409);
          updates = { status: "rejected" };
          break;
        case "approve_pending_manifest": {
          const state = data.service?.manifest;
          const pending = serviceManifestSchema.safeParse(state?.pending);
          if (!state || !state.pending_sha256 || !pending.success) {
            throw new ReviewRefused("There is no valid pending manifest change.", 409);
          }
          updates = manifestListingUpdate(data, pending.data, { url: state.url, sha256: state.pending_sha256 }, now);
          break;
        }
        case "reject_pending_manifest":
          if (!data.service?.manifest?.pending) throw new ReviewRefused("There is no pending manifest change.", 409);
          updates = { "service.manifest.pending": null, "service.manifest.pending_sha256": null };
          break;
      }

      const stamped = { ...updates, reviewed_at: now, reviewed_by: user.uid, review_notes: notes || null, updated_at: now };
      transaction.update(ref, stamped);
      return { ...data, ...stamped } as Omit<BusinessListingRecord, "id">;
    });

    invalidateCallableServicesCache();
    await writeAuditEvent({
      userId: user.uid,
      category: "connector_review",
      action: `listing_${action}`,
      resourceId: id,
      metadata: { owner: updated.owner_user_id, status: updated.status },
      severity: "medium",
    });
    return NextResponse.json({ listing: publicListingRecord(id, updated) });
  } catch (error) {
    if (error instanceof ReviewRefused) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    log.error("Unable to review a listing:", error);
    return NextResponse.json({ error: "Unable to review this listing." }, { status: 500 });
  }
}
