import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import type { ServiceEnablementRecord } from "@/lib/firebase/schema";
import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { createServerLogger } from "@/lib/server-logger";
import { writeAuditEvent } from "@/lib/audit/writer";
import { serviceRuntimeBlocker } from "@/lib/rearvy-connectors/services/service-runtime-state";
import { serviceAudienceAllows } from "@/lib/rearvy-connectors/services/service-audience";
import {
  getServiceEnablement,
  listUserServiceEnablements,
  loadServiceListing,
  saveServiceEnablement,
} from "@/lib/rearvy-connectors/services/service-store";

export const runtime = "nodejs";

const log = createServerLogger("ServiceEnablementsApi");

/**
 * A user's permission for Rearvy to call a published service on their behalf.
 * Enabling a service is what makes its tools available in that user's chat;
 * the service only ever learns an opaque reference, never who the user is.
 */

function publicEnablement(record: ServiceEnablementRecord) {
  return {
    listing_id: record.listing_id,
    status: record.status,
    granted_tool_ids: record.granted_tool_ids,
    preferred: record.preferred,
    account_link: record.account_link,
    updated_at: record.updated_at,
  };
}

function readListingId(value: unknown) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value) ? value : null;
}

export async function GET(request: NextRequest) {
  try {
    const { user, error } = await requireAuth(request);
    if (error) return error;
    const enablements = await listUserServiceEnablements(user.uid);
    return NextResponse.json({ enablements: enablements.map(publicEnablement) });
  } catch (error) {
    log.error("Unable to list service enablements:", error);
    return NextResponse.json({ error: "Unable to load your services." }, { status: 500 });
  }
}

/** Enables a service, optionally for a subset of its tools. */
export async function POST(request: NextRequest) {
  try {
    const { user, error } = await requireAuth(request);
    if (error) return error;

    const body = await readJsonRecord(request);
    const listingId = readListingId(body.listing_id);
    if (!listingId) {
      return NextResponse.json({ error: "Choose a service to enable." }, { status: 400 });
    }

    const loaded = await loadServiceListing(listingId);
    if (
      !loaded ||
      serviceRuntimeBlocker(loaded.record) ||
      !(await serviceAudienceAllows(loaded.record, user.uid))
    ) {
      return NextResponse.json(
        { error: "This service is not available to enable right now." },
        { status: 404 }
      );
    }

    const declared = loaded.definition.tools.map((tool) => tool.id);
    const requested = Array.isArray(body.tool_ids)
      ? body.tool_ids.filter((id): id is string => typeof id === "string" && declared.includes(id))
      : declared;
    if (requested.length === 0) {
      return NextResponse.json({ error: "Select at least one tool." }, { status: 400 });
    }

    const enablement = await saveServiceEnablement({
      userId: user.uid,
      listingId,
      status: "enabled",
      grantedToolIds: requested,
      ...(typeof body.preferred === "boolean" ? { preferred: body.preferred } : {}),
    });

    await writeAuditEvent({
      userId: user.uid,
      category: "connector",
      action: "service_enabled",
      resourceId: listingId,
      metadata: { tools: requested, writeTools: loaded.definition.tools.filter((tool) => requested.includes(tool.id) && tool.risk !== "read").length },
      severity: "low",
    });

    return NextResponse.json({ enablement: publicEnablement(enablement) });
  } catch (error) {
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    log.error("Unable to enable a service:", error);
    return NextResponse.json({ error: "Unable to enable this service." }, { status: 500 });
  }
}

/** Marks a service as preferred (or not) for tasks several services can do. */
export async function PATCH(request: NextRequest) {
  try {
    const { user, error } = await requireAuth(request);
    if (error) return error;

    const body = await readJsonRecord(request);
    const listingId = readListingId(body.listing_id);
    if (!listingId || typeof body.preferred !== "boolean") {
      return NextResponse.json({ error: "Say which service and whether it is preferred." }, { status: 400 });
    }

    const existing = await getServiceEnablement(user.uid, listingId);
    if (!existing || existing.status !== "enabled") {
      return NextResponse.json({ error: "Enable this service first." }, { status: 409 });
    }

    const enablement = await saveServiceEnablement({
      userId: user.uid,
      listingId,
      status: "enabled",
      preferred: body.preferred,
    });
    return NextResponse.json({ enablement: publicEnablement(enablement) });
  } catch (error) {
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    log.error("Unable to update a service preference:", error);
    return NextResponse.json({ error: "Unable to update this service." }, { status: 500 });
  }
}

/** Disables a service. Its tools leave the user's chat immediately. */
export async function DELETE(request: NextRequest) {
  try {
    const { user, error } = await requireAuth(request);
    if (error) return error;

    const listingId = readListingId(request.nextUrl.searchParams.get("listing_id"));
    if (!listingId) {
      return NextResponse.json({ error: "Choose a service to disable." }, { status: 400 });
    }

    const existing = await getServiceEnablement(user.uid, listingId);
    if (!existing) return NextResponse.json({ disabled: true });

    await saveServiceEnablement({ userId: user.uid, listingId, status: "disabled" });
    await writeAuditEvent({
      userId: user.uid,
      category: "connector",
      action: "service_disabled",
      resourceId: listingId,
      metadata: {},
      severity: "low",
    });
    return NextResponse.json({ disabled: true });
  } catch (error) {
    log.error("Unable to disable a service:", error);
    return NextResponse.json({ error: "Unable to disable this service." }, { status: 500 });
  }
}
