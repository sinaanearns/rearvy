import { NextResponse } from "next/server";
import { listApprovedAppCatalog } from "@/lib/rearvy-connectors/approved-apps";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";

const log = createServerLogger("VerifiedConnectorCatalogApi");

export async function GET() {
  try {
    const connectors = await listApprovedAppCatalog();
    return NextResponse.json({ connectors });
  } catch (error) {
    log.error("Unable to load approved Apps catalog:", error);
    return NextResponse.json({ error: "Unable to load connector catalog." }, { status: 500 });
  }
}
