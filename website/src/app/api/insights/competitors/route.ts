import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { isFirecrawlConfigured } from "@/lib/firecrawl/client";
import { CompetitorsNotConfiguredError, competitorServiceFor, createFirestoreCompetitorStore } from "@/lib/insights/competitor-runtime";
import { CompetitorError } from "@/lib/insights/competitors";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";
// Reading a site and summarising it takes a while.
export const maxDuration = 120;

const log = createServerLogger("InsightsCompetitorsApi");
const PRIVATE = { "Cache-Control": "private, no-store" };

function failure(error: unknown) {
  if (error instanceof CompetitorError) return NextResponse.json({ error: error.message }, { status: error.status, headers: PRIVATE });
  if (error instanceof CompetitorsNotConfiguredError) return NextResponse.json({ error: error.message }, { status: 503, headers: PRIVATE });
  if (isRequestBodyError(error)) return NextResponse.json({ error: error.message }, { status: 400, headers: PRIVATE });
  log.error("Competitor request failed:", error);
  return NextResponse.json({ error: "Unable to complete the request." }, { status: 500, headers: PRIVATE });
}

/** The competitors this account follows, with their latest readings. Works even when reading sites is not set up. */
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const competitors = await createFirestoreCompetitorStore(adminDb).list(auth.user.uid);
    return NextResponse.json({ competitors, available: isFirecrawlConfigured() }, { headers: PRIVATE });
  } catch (error) {
    return failure(error);
  }
}

/**
 * Body: { action: "add", url, name? } | { action: "refresh", id } | { action: "suggest" }.
 * Adding costs nothing; refreshing and suggesting each read the public web and
 * count against a daily allowance.
 */
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  const userId = auth.user.uid;
  try {
    const body = await readJsonRecord(request);
    const service = competitorServiceFor(userId);
    switch (body.action) {
      case "add":
        return NextResponse.json({ competitor: await service.add({ userId, url: body.url, name: body.name }) }, { status: 201, headers: PRIVATE });
      case "refresh":
        if (typeof body.id !== "string") throw new CompetitorError("Choose a competitor.");
        return NextResponse.json({ competitor: await service.refresh(userId, body.id) }, { headers: PRIVATE });
      case "suggest": {
        const profile = (await adminDb.collection(COLLECTIONS.PROFILES).doc(userId).get()).data() ?? {};
        const site = (await adminDb.collection(COLLECTIONS.WEBSITES).where("user_id", "==", userId).limit(1).get()).docs[0]?.data();
        const suggestions = await service.suggest({
          userId,
          businessName: typeof profile.business_name === "string" ? profile.business_name : "",
          businessType: typeof profile.business_type === "string" ? profile.business_type : "",
          ownDomain: typeof site?.domain === "string" ? site.domain : null,
        });
        return NextResponse.json({ suggestions }, { headers: PRIVATE });
      }
      default:
        throw new CompetitorError("Choose add, refresh or suggest.");
    }
  } catch (error) {
    return failure(error);
  }
}

/** Stops following a competitor. Query: ?id= */
export async function DELETE(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const id = request.nextUrl.searchParams.get("id") ?? "";
    if (!(await createFirestoreCompetitorStore(adminDb).remove(auth.user.uid, id))) throw new CompetitorError("Competitor not found.", 404);
    return NextResponse.json({ ok: true }, { headers: PRIVATE });
  } catch (error) {
    return failure(error);
  }
}
