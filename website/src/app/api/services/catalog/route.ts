import { NextResponse } from "next/server";
import { createServerLogger } from "@/lib/server-logger";
import { toPublicServiceEntry } from "@/lib/business-listings/service-catalog-view";
import { listCallableServices } from "@/lib/rearvy-connectors/services/service-store";

export const runtime = "nodejs";

const log = createServerLogger("ServiceCatalogApi");

/**
 * Published services a user can enable: reviewed, connection-checked, and
 * healthy. The same public information the knowledge pages publish, in a
 * shape the Apps page renders; nothing operational leaves the server.
 */
export async function GET() {
  try {
    const services = (await listCallableServices())
      .map((loaded) =>
        toPublicServiceEntry({
          id: loaded.id,
          name: loaded.record.name,
          kind: loaded.record.kind,
          url: loaded.record.url,
          category: loaded.record.category,
          description: loaded.record.description,
          definition: loaded.definition,
        })
      )
      .sort((left, right) => left.name.localeCompare(right.name));

    return NextResponse.json({ services });
  } catch (error) {
    log.error("Unable to list published services:", error);
    return NextResponse.json({ error: "Unable to load services." }, { status: 500 });
  }
}
