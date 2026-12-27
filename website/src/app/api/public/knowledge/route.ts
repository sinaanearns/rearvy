import { NextResponse } from "next/server";

import { getConfiguredAppOrigin } from "@/lib/utils/url";
import { buildRearvyKnowledge } from "@/lib/rearvy-knowledge/knowledge-source";
import { listPublishedKnowledgeBusinesses } from "@/lib/rearvy-knowledge/published-listings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The same document `/llms.txt` serves, as JSON, for anything that would
 * rather parse than read. Public and unauthenticated by design — it carries
 * only what Rearvy already publishes about itself and its listed businesses.
 */
export async function GET() {
  const businesses = await listPublishedKnowledgeBusinesses();
  const knowledge = buildRearvyKnowledge(getConfiguredAppOrigin(), businesses);

  return NextResponse.json(knowledge, {
    headers: {
      "Cache-Control": "public, max-age=300, s-maxage=300, stale-while-revalidate=86400",
    },
  });
}
