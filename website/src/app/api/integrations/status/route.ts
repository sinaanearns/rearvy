import { NextResponse, type NextRequest } from "next/server";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { getConfiguredIntegrationProviders } from "@/lib/integrations/provider-config";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("IntegrationStatusApi");

async function countUserDocs(collection: string, userId: string) {
  const snapshot = await adminDb
    .collection(collection)
    .where("user_id", "==", userId)
    .count()
    .get();
  return snapshot.data().count;
}

export async function GET(request: NextRequest) {
  try {
    // Get user from Authorization header
    const authHeader = request.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const token = authHeader.split("Bearer ")[1];
    const decodedToken = await adminAuth.verifyIdToken(token);
    const userId = decodedToken.uid;

    // Keep the detail lists, but use aggregation queries for count-only data.
    const [
      integrationsSnapshot,
      websitesSnapshot,
      productsSnapshot,
      ordersSnapshot,
      videosSnapshot,
      youtubeCommentsSnapshot,
      instagramPostsSnapshot,
      instagramCommentsSnapshot,
      websitePageviewsSnapshot,
      websiteSessionsSnapshot,
      facebookPostsSnapshot,
      facebookCommentsSnapshot,
      githubReposSnapshot,
      githubIssuesSnapshot,
      githubPullRequestsSnapshot,
      razorpayPaymentsSnapshot,
      gmailMessagesSnapshot,
      excelWorkbooksSnapshot,
      excelRowsSnapshot,
    ] = await Promise.all([
      adminDb.collection(COLLECTIONS.INTEGRATIONS).where("user_id", "==", userId).get(),
      adminDb.collection(COLLECTIONS.WEBSITES).where("user_id", "==", userId).get(),
      countUserDocs(COLLECTIONS.PRODUCTS, userId),
      countUserDocs(COLLECTIONS.ORDERS, userId),
      countUserDocs(COLLECTIONS.YOUTUBE_VIDEOS, userId),
      countUserDocs(COLLECTIONS.YOUTUBE_COMMENTS, userId),
      countUserDocs(COLLECTIONS.INSTAGRAM_POSTS, userId),
      countUserDocs(COLLECTIONS.INSTAGRAM_COMMENTS, userId),
      countUserDocs(COLLECTIONS.WEBSITE_PAGEVIEWS, userId),
      countUserDocs(COLLECTIONS.WEBSITE_SESSIONS, userId),
      countUserDocs(COLLECTIONS.FACEBOOK_POSTS, userId),
      countUserDocs(COLLECTIONS.FACEBOOK_COMMENTS, userId),
      countUserDocs(COLLECTIONS.GITHUB_REPOS, userId),
      countUserDocs(COLLECTIONS.GITHUB_ISSUES, userId),
      countUserDocs(COLLECTIONS.GITHUB_PULL_REQUESTS, userId),
      countUserDocs(COLLECTIONS.RAZORPAY_PAYMENTS, userId),
      countUserDocs(COLLECTIONS.GMAIL_MESSAGES, userId),
      countUserDocs(COLLECTIONS.EXCEL_WORKBOOKS, userId),
      countUserDocs(COLLECTIONS.EXCEL_ROWS, userId),
    ]);

    const integrations = integrationsSnapshot.docs.map((doc) => ({
      ...doc.data(),
      id: doc.id,
    }));
    const websites = websitesSnapshot.docs.map((doc) => ({
      ...doc.data(),
      id: doc.id,
    }));

    return NextResponse.json({
      integrations,
      websites,
      configuredProviders: getConfiguredIntegrationProviders(),
      syncedData: {
        products: productsSnapshot,
        orders: ordersSnapshot,
        videos: videosSnapshot,
        youtubeComments: youtubeCommentsSnapshot,
        instagramPosts: instagramPostsSnapshot,
        instagramComments: instagramCommentsSnapshot,
        websitePageviews: websitePageviewsSnapshot,
        websiteSessions: websiteSessionsSnapshot,
        facebookPosts: facebookPostsSnapshot,
        facebookComments: facebookCommentsSnapshot,
        githubRepos: githubReposSnapshot,
        githubIssues: githubIssuesSnapshot,
        githubPullRequests: githubPullRequestsSnapshot,
        razorpayPayments: razorpayPaymentsSnapshot,
        gmailMessages: gmailMessagesSnapshot,
        excelWorkbooks: excelWorkbooksSnapshot,
        excelRows: excelRowsSnapshot,
      },
    });
  } catch (error) {
    log.error("Status route error:", error);
    return NextResponse.json(
      { error: "Failed to fetch status" },
      { status: 500 }
    );
  }
}
