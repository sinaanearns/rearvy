import { NextResponse, type NextRequest } from "next/server";
import { readServiceEarnings } from "@/lib/developer/service-earnings";
import { requireConnectorPublisher } from "@/lib/rearvy-connectors/publisher-auth";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";

const log = createServerLogger("BusinessEarningsApi");

/** What this business earned from tools people paid for with Rearvy credits. */
export async function GET(request: NextRequest) {
  try {
    const { user, error } = await requireConnectorPublisher(request);
    if (error) return error;
    return NextResponse.json(await readServiceEarnings(user.uid), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    log.error("Unable to read earnings:", error);
    return NextResponse.json({ error: "Unable to load earnings." }, { status: 500 });
  }
}
