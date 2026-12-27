import { NextResponse, type NextRequest } from "next/server";

import { PUBLIC_API_OPENAPI_DOCUMENT } from "@/lib/developer/public-api-openapi";
import {
  publicApiRequestHeaders,
  resolvePublicApiRequestId,
} from "@/lib/developer/public-api-request-context";

export const revalidate = 3600;

/** Public, cacheable OpenAPI 3.1 contract for SDK and client generation. */
export function GET(request: NextRequest) {
  const requestId = resolvePublicApiRequestId(request.headers);
  return NextResponse.json(PUBLIC_API_OPENAPI_DOCUMENT, {
    headers: {
      "Cache-Control": "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400",
      ...publicApiRequestHeaders(requestId),
    },
  });
}
