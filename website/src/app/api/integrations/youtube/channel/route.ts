import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { requestedIntegrationId, resolveAccountDoc } from "@/lib/integrations/accounts";
import {
  findYouTubeChannelForUser,
  getYouTubeAnalyticsForUser,
  getYouTubeVideosForUser,
} from "@/lib/integrations/youtube/queries";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("YouTubeChannelApi");

export async function GET(request: NextRequest) {
  const { user, error: authError } = await requireAuth(request);
  if (authError) return authError;

  try {
    // Get the active YouTube integration
    // The account the request names, or the platform's default.
    const integrationSnapshotDoc = await resolveAccountDoc(adminDb, user.uid, "youtube", {
      integrationId: await requestedIntegrationId(request),
      activeOnly: true,
    });

    if (!integrationSnapshotDoc) {
      return NextResponse.json(
        { error: "No active YouTube integration found" },
        { status: 404 }
      );
    }

    const integration = integrationSnapshotDoc.data();
    const channelId =
      typeof integration.provider_account_id === "string"
        ? integration.provider_account_id
        : "";
    if (!channelId) {
      return NextResponse.json(
        { error: "YouTube integration needs to be reconnected" },
        { status: 409 }
      );
    }

    // Get channel data
    const channelData = await findYouTubeChannelForUser(
      adminDb,
      user.uid,
      channelId
    );

    if (!channelData) {
      return NextResponse.json(
        { error: "Channel data not found. Please sync your YouTube data first." },
        { status: 404 }
      );
    }

    // Get recent videos (last 20)
    const videos = await getYouTubeVideosForUser(adminDb, user.uid, {
      channelId,
      sortBy: "synced_at",
      sortDirection: "desc",
      limit: 20,
    });

    // Get recent analytics (last 30 days)
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const analytics = await getYouTubeAnalyticsForUser(adminDb, user.uid, {
      channelId,
      sinceDate: thirtyDaysAgo.toISOString().split("T")[0],
      sortDirection: "asc",
    });

    // Calculate summary metrics
    const totalViews = analytics.reduce((sum, a) => sum + ((a.views as number) || 0), 0);
    const totalSubscribersGained = analytics.reduce((sum, a) => sum + ((a.subscribers_gained as number) || 0), 0);
    const totalSubscribersLost = analytics.reduce((sum, a) => sum + ((a.subscribers_lost as number) || 0), 0);
    const avgViewDuration = analytics.length > 0
      ? analytics.reduce((sum, a) => sum + ((a.average_view_duration as number) || 0), 0) / analytics.length
      : 0;

    return NextResponse.json({
      channel: {
        id: channelData.channel_id,
        title: channelData.title,
        description: channelData.description,
        customUrl: channelData.custom_url,
        thumbnailUrl: channelData.thumbnail_url,
        country: channelData.country,
        publishedAt: channelData.published_at,
        subscriberCount: channelData.subscriber_count,
        videoCount: channelData.video_count,
        viewCount: channelData.view_count,
        lastSynced: channelData.synced_at,
      },
      recentVideos: videos,
      analytics: {
        last30Days: analytics,
        summary: {
          totalViews,
          totalSubscribersGained,
          totalSubscribersLost,
          netSubscriberGrowth: totalSubscribersGained - totalSubscribersLost,
          averageViewDuration: Math.round(avgViewDuration),
        },
      },
      integration: {
        status: integration.status,
        lastSyncedAt: integration.last_synced_at,
        accountName: integration.provider_account_name,
      },
    });
  } catch (error) {
    log.error("YouTube channel data error:", error);
    return NextResponse.json({ error: "Failed to fetch channel data" }, { status: 500 });
  }
}
