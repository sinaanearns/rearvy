import { NextRequest, NextResponse } from "next/server";

import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { isFirecrawlConfigured } from "@/lib/firecrawl/client";
import { loadBusinessOverview } from "@/lib/insights/business-loader";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";

const log = createServerLogger("InsightsOverviewApi");

/**
 * How the signed-in person's business is doing, from the store data Rearvy has
 * synced, plus who they are and what is connected so the screen can say what is
 * missing instead of showing empty charts.
 */
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  const userId = auth.user.uid;

  try {
    const [business, profile, integrations, websites] = await Promise.all([
      loadBusinessOverview(adminDb, userId),
      adminDb.collection(COLLECTIONS.PROFILES).doc(userId).get(),
      adminDb.collection(COLLECTIONS.INTEGRATIONS).where("user_id", "==", userId).get(),
      adminDb.collection(COLLECTIONS.WEBSITES).where("user_id", "==", userId).limit(5).get(),
    ]);
    const profileData = profile.data() ?? {};
    return NextResponse.json(
      {
        ...business,
        profile: {
          name: typeof profileData.business_name === "string" ? profileData.business_name : "",
          type: typeof profileData.business_type === "string" ? profileData.business_type : "",
        },
        connected: integrations.docs
          .map((doc) => doc.data())
          .filter((data) => typeof data.provider === "string")
          .map((data) => ({ provider: data.provider as string, status: typeof data.status === "string" ? data.status : "unknown" })),
        ownDomain: websites.docs.map((doc) => doc.data().domain).find((domain): domain is string => typeof domain === "string") ?? null,
        competitorsAvailable: isFirecrawlConfigured(),
      },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    log.error("Loading the business overview failed:", error);
    return NextResponse.json({ error: "Could not load your business insights." }, { status: 500 });
  }
}
