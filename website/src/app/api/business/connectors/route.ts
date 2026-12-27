import { NextResponse, type NextRequest } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS, type ConnectorDefinitionRecord } from "@/lib/firebase/schema";
import { createServerLogger } from "@/lib/server-logger";
import { requireConnectorPublisher } from "@/lib/rearvy-connectors/publisher-auth";
import { publicConnectorRecord } from "@/lib/rearvy-connectors/publisher-registry";

export const runtime = "nodejs";

const log = createServerLogger("BusinessConnectorsApi");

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
    const { user, publisher } = authorization;

    const snapshot = await adminDb
      .collection(COLLECTIONS.CONNECTOR_DEFINITIONS)
      .where("publisher_user_id", "==", user.uid)
      .limit(100)
      .get();
    const connectors = snapshot.docs
      .map((doc) =>
        publicConnectorRecord(
          doc.id,
          doc.data() as Omit<ConnectorDefinitionRecord, "id">
        ) as unknown as Record<string, unknown> & { id: string }
      )
      .sort(
        (left, right) =>
          timestampSortValue(right.updated_at) - timestampSortValue(left.updated_at)
      );

    return NextResponse.json({
      connectors,
      publisher: {
        registered: true,
        accessSource: publisher.accessSource,
      },
    });
  } catch (error) {
    log.error("Unable to list publisher connectors:", error);
    return NextResponse.json({ error: "Unable to load connectors." }, { status: 500 });
  }
}
