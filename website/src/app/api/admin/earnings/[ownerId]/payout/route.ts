import { NextResponse, type NextRequest } from "next/server";
import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { writeAuditEvent } from "@/lib/audit/writer";
import { recordServicePayout } from "@/lib/developer/service-earnings";
import { requireRearvyAdmin } from "@/lib/firebase/admin-authorization";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";

const log = createServerLogger("AdminEarningsPayoutApi");

/**
 * Records a payout Rearvy made to a business outside the app. Only an admin
 * can record one, and never for more than the business's payable earnings.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ ownerId: string }> }) {
  try {
    const { user, error } = await requireRearvyAdmin(request);
    if (error) return error;
    const { ownerId } = await params;
    const body = await readJsonRecord(request);
    const amount = typeof body.amount_microusd === "number" ? body.amount_microusd : NaN;
    const reference = typeof body.reference === "string" ? body.reference.trim() : "";
    if (!Number.isSafeInteger(amount) || amount <= 0 || reference.length < 3) {
      return NextResponse.json(
        { error: "Send amount_microusd (a whole number above zero) and the transfer reference." },
        { status: 400 }
      );
    }
    const result = await recordServicePayout({ ownerUserId: ownerId, amountMicrousd: amount, reference, adminUserId: user.uid });
    if (!result.ok) {
      return NextResponse.json(
        { error: "That is more than this business can be paid now.", payable_microusd: result.payableMicrousd },
        { status: 409 }
      );
    }
    await writeAuditEvent({
      userId: user.uid,
      category: "connector_review",
      action: "service_payout_recorded",
      resourceId: ownerId,
      metadata: { amount_microusd: amount, reference },
      severity: "high",
    });
    return NextResponse.json(result.summary);
  } catch (error) {
    if (isRequestBodyError(error)) return NextResponse.json({ error: error.message }, { status: 400 });
    log.error("Unable to record a payout:", error);
    return NextResponse.json({ error: "Unable to record the payout." }, { status: 500 });
  }
}
