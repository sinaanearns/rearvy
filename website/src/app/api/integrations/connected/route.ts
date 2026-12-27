import { NextResponse, type NextRequest } from "next/server";

import { requireAuth } from "@/lib/firebase/middleware";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("ConnectedIntegrationsApi");
const MAX_CONNECTED_ITEMS = 50;

function readString(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function serializeTimestamp(value: unknown) {
  if (value instanceof Date) {
    return value.toISOString();
  }

  if (typeof value === "string" && value.trim()) {
    return value;
  }

  if (value && typeof value === "object" && "toDate" in value) {
    const toDate = value.toDate;
    if (typeof toDate === "function") {
      const date = toDate();
      return date instanceof Date ? date.toISOString() : null;
    }
  }

  return null;
}

export async function GET(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) {
    return error;
  }

  try {
    const [integrationSnapshot, websiteSnapshot] = await Promise.all([
      adminDb
        .collection(COLLECTIONS.INTEGRATIONS)
        .where("user_id", "==", user.uid)
        .limit(MAX_CONNECTED_ITEMS)
        .get(),
      adminDb
        .collection(COLLECTIONS.WEBSITES)
        .where("user_id", "==", user.uid)
        .limit(MAX_CONNECTED_ITEMS)
        .get(),
    ]);

    const integrations = integrationSnapshot.docs.map((doc) => {
      const data = doc.data();
      return {
        id: doc.id,
        provider: readString(data.provider),
        accountName: readString(data.provider_account_name),
        status: readString(data.status) || "attention",
        lastSyncedAt: serializeTimestamp(data.last_synced_at),
      };
    });

    const websites = websiteSnapshot.docs.map((doc) => {
      const data = doc.data();
      return {
        id: doc.id,
        name: readString(data.name),
        domain: readString(data.domain),
        isActive: data.is_active !== false,
        updatedAt: serializeTimestamp(data.updated_at),
      };
    });

    return NextResponse.json(
      { integrations, websites },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (routeError) {
    log.error("Connected app projection failed:", routeError);
    return NextResponse.json(
      { error: "Connected apps could not be loaded." },
      { status: 500 }
    );
  }
}
