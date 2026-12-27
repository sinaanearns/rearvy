import { getConfiguredAppOrigin } from "@/lib/utils/url";
import {
  buildRearvyKnowledge,
  renderKnowledgeText,
} from "@/lib/rearvy-knowledge/knowledge-source";
import { listPublishedKnowledgeBusinesses } from "@/lib/rearvy-knowledge/published-listings";

export const runtime = "nodejs";
// The document is generated from live published listings. Do not make the
// desktop release builder contact Firestore while collecting static pages.
export const dynamic = "force-dynamic";

/**
 * Rebuilt every five minutes. Long enough that a crawl storm cannot hammer
 * Firestore, short enough that a newly published listing shows up the same
 * afternoon.
 */
export const revalidate = 300;

export async function GET() {
  const businesses = await listPublishedKnowledgeBusinesses();
  const knowledge = buildRearvyKnowledge(getConfiguredAppOrigin(), businesses);

  return new Response(renderKnowledgeText(knowledge), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=300, s-maxage=300, stale-while-revalidate=86400",
    },
  });
}
