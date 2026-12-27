import type { NextRequest } from "next/server";
import { createServerLogger } from "@/lib/server-logger";
import { requireServiceCaller, servicesApiJson } from "@/lib/services-api/caller";
import { describeServiceTools, listServicesVisibleTo } from "@/lib/services-api/hosted-calls-deps";

export const runtime = "nodejs";

const log = createServerLogger("ServicesToolsApi");
const MAX_RESULTS = 100;

/**
 * The registered tools this person can use, by public name, with each tool's
 * input schema and declared pricing per plan, so the calling app knows what
 * is free and what costs money before it asks. `q` filters by name or text.
 */
export async function GET(request: NextRequest) {
  const auth = await requireServiceCaller(request, "read");
  if (auth.error) return auth.error;
  try {
    const query = (request.nextUrl.searchParams.get("q") ?? "").trim().toLowerCase().slice(0, 100);
    const tools = (await listServicesVisibleTo(auth.caller.userId))
      .flatMap(describeServiceTools)
      .filter(
        (tool) =>
          !query ||
          [tool.name, tool.title, tool.description, tool.service.name].some((text) =>
            text.toLowerCase().includes(query)
          )
      )
      .slice(0, MAX_RESULTS);
    return servicesApiJson(auth.requestId, { object: "list", data: tools });
  } catch (error) {
    log.error(`Unable to list service tools (${auth.requestId}):`, error);
    return servicesApiJson(auth.requestId, { error: { type: "server_error", message: "Unable to list tools." } }, 500);
  }
}
