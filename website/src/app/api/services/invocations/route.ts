import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import {
  formatServiceCostAmount,
  type ServiceCostAmount,
} from "@/lib/rearvy-connectors/services/service-contract";
import {
  loadServiceInvocation,
  loadServiceListing,
} from "@/lib/rearvy-connectors/services/service-store";
import type { ServiceCostAmountRecord } from "@/lib/firebase/schema";

export const runtime = "nodejs";

const log = createServerLogger("ServiceInvocationsApi");

function toCost(value: ServiceCostAmountRecord | null | undefined): ServiceCostAmount | null {
  if (!value) return null;
  if (typeof value.credits === "number") return { credits: value.credits };
  if (typeof value.amount === "number" && value.currency) {
    return { amount: value.amount, currency: value.currency };
  }
  return null;
}

/**
 * The verified cost behind a pending approval, for the approval card. It is
 * the quote Rearvy recorded when it asked — exactly what the call will be held
 * to — read only by the user whose tool call it is.
 */
export async function GET(request: NextRequest) {
  try {
    const { user, error } = await requireAuth(request);
    if (error) return error;

    const toolCallId = request.nextUrl.searchParams.get("tool_call_id") ?? "";
    if (!toolCallId || toolCallId.length > 200) {
      return NextResponse.json({ error: "A tool call id is required." }, { status: 400 });
    }

    const record = await loadServiceInvocation(user.uid, toolCallId);
    if (!record) return NextResponse.json({ error: "Not found." }, { status: 404 });

    const loaded = await loadServiceListing(record.listing_id);
    const tool = loaded?.definition.tools.find((candidate) => candidate.id === record.tool_id) ?? null;
    const estimate = toCost(record.quote?.estimate);
    const maxCost = toCost(record.quote?.max_cost);

    return NextResponse.json({
      app_name: loaded?.record.name ?? null,
      logo_url: loaded?.definition.branding.logoUrl ?? null,
      tool_name: tool?.name ?? null,
      risk: tool?.risk ?? null,
      access: record.access,
      state: record.state,
      quote:
        record.quote && estimate && maxCost
          ? {
              estimate_label: formatServiceCostAmount(estimate),
              max_label: formatServiceCostAmount(maxCost),
              expires_at: record.quote.expires_at,
            }
          : null,
    });
  } catch (error) {
    log.error("Unable to read a service invocation:", error);
    return NextResponse.json({ error: "Unable to load this request." }, { status: 500 });
  }
}
