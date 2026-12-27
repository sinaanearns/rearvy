import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { writeAuditEvent } from "@/lib/audit/writer";
import { createServerLogger } from "@/lib/server-logger";
import {
  formatServiceCostAmount,
  type ServiceCostAmount,
} from "@/lib/rearvy-connectors/services/service-contract";
import { loadServiceListing } from "@/lib/rearvy-connectors/services/service-store";
import { getPurchasedCreditAvailable } from "@/lib/developer/api-credit-store";
import {
  approveHostedCall,
  declineHostedCall,
  hostedToolCallId,
} from "@/lib/services-api/hosted-calls";
import { createHostedCallDeps } from "@/lib/services-api/hosted-calls-deps";
import { CONTACT_EMAIL } from "@/lib/utils/constants";

export const runtime = "nodejs";
export const maxDuration = 120;

const log = createServerLogger("ServiceCallApprovalApi");
const NO_STORE = { "Cache-Control": "no-store" };

function costLabel(cost: Record<string, unknown> | undefined): string | null {
  if (!cost) return null;
  if (typeof cost.credits === "number") return formatServiceCostAmount({ credits: cost.credits });
  if (typeof cost.amount === "number" && typeof cost.currency === "string") {
    return formatServiceCostAmount({ amount: cost.amount, currency: cost.currency } as ServiceCostAmount);
  }
  return null;
}

/**
 * What the approval page shows the person: who asked, which service and tool,
 * with what arguments, why it waits, and the quoted price. Only the person the
 * call is for can read it; anyone else gets the same answer as a missing call.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ callId: string }> }) {
  try {
    const { user, error } = await requireAuth(request);
    if (error) return error;
    const { callId } = await params;
    const deps = createHostedCallDeps();
    const call = await deps.loadCall(callId);
    if (!call || call.user_id !== user.uid) {
      return NextResponse.json({ error: "This request was not found." }, { status: 404, headers: NO_STORE });
    }
    const [loaded, invocation] = await Promise.all([
      loadServiceListing(call.listing_id),
      deps.loadInvocation(user.uid, hostedToolCallId(call.id)),
    ]);
    const tool = loaded?.definition.tools.find((candidate) => candidate.id === call.tool_id);
    // A Rearvy-credits tool is paid from purchased credit, which the person may need to top up.
    const paidByRearvy = invocation?.access === "rearvy_credits";
    const purchasedAvailable = paidByRearvy ? await getPurchasedCreditAvailable(user.uid) : null;
    return NextResponse.json(
      {
        id: call.id,
        status: call.status,
        app: call.caller_name,
        service: loaded
          ? {
              name: loaded.record.name,
              url: loaded.record.url,
              logo_url: loaded.definition.branding.logoUrl,
              reviewed: loaded.record.status === "published",
            }
          : null,
        tool: tool ? { name: tool.name, description: tool.description, risk: tool.risk } : null,
        arguments: call.arguments,
        reasons: call.approval_reasons,
        price: invocation?.quote
          ? {
              estimate: costLabel(invocation.quote.estimate as Record<string, unknown>),
              max: costLabel(invocation.quote.max_cost as Record<string, unknown>),
            }
          : null,
        payment: paidByRearvy
          ? {
              method: "rearvy_credits",
              purchased_available_usd: (purchasedAvailable ?? 0) / 1_000_000,
              top_up_contact: CONTACT_EMAIL,
            }
          : invocation?.quote
            ? { method: "service" }
            : null,
        expires_at: call.expires_at,
        failure: call.failure,
      },
      { headers: NO_STORE }
    );
  } catch (error) {
    log.error("Unable to load a service call for approval:", error);
    return NextResponse.json({ error: "Unable to load this request." }, { status: 500, headers: NO_STORE });
  }
}

/** The person's decision. Approving remembers the app for this service and tool, then runs the call. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ callId: string }> }) {
  try {
    const { user, error } = await requireAuth(request);
    if (error) return error;
    const { callId } = await params;
    const body = await readJsonRecord(request);
    if (body.action !== "approve" && body.action !== "decline") {
      return NextResponse.json({ error: "Choose approve or decline." }, { status: 400, headers: NO_STORE });
    }
    const deps = createHostedCallDeps();
    const result =
      body.action === "approve"
        ? await approveHostedCall(deps, user.uid, callId)
        : await declineHostedCall(deps, user.uid, callId);
    if (!result.ok) {
      return NextResponse.json({ error: result.message, code: result.code }, { status: result.status, headers: NO_STORE });
    }
    await writeAuditEvent({
      userId: user.uid,
      category: "connector",
      action: body.action === "approve" ? "service_call_approved" : "service_call_declined",
      resourceId: callId,
      metadata: {
        caller: result.call.caller_id,
        listing_id: result.call.listing_id,
        tool_id: result.call.tool_id,
        status: result.call.status,
      },
      severity: body.action === "approve" ? "medium" : "low",
    });
    return NextResponse.json(
      { id: result.call.id, status: result.call.status, failure: result.call.failure },
      { headers: NO_STORE }
    );
  } catch (error) {
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error.message }, { status: 400, headers: NO_STORE });
    }
    log.error("Unable to decide a service call:", error);
    return NextResponse.json({ error: "Unable to complete this request." }, { status: 500, headers: NO_STORE });
  }
}
