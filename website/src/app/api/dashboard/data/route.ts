import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { normalizeRearvyDisplayText } from "@/lib/brand-display";
import { dashboardHistory } from "@/lib/chat/dashboard-history";
import { isFirestoreQuotaError } from "@/lib/assistant-alerts-resilience";
import { handleApiError } from "@/lib/api-error";
import { createServerLogger } from "@/lib/server-logger";
import { normalizeSubscriptionPlan } from "@/lib/plans";

const log = createServerLogger("DashboardDataApi");

export async function GET(request: NextRequest) {
  let userId: string | null = null;
  try {
    const { user, error: authError } = await requireAuth(request);
    if (authError) return authError;
    userId = user.uid;

    try {
      // Fetch profile
      const profileDoc = await adminDb
        .collection(COLLECTIONS.PROFILES)
        .doc(user.uid)
        .get();
      const profile = profileDoc.data();
      const userName = normalizeRearvyDisplayText(profile?.full_name);

      const recentChats = (await dashboardHistory(user.uid))
        .slice(0, 20)
        .map((chat) => ({
          ...chat,
          title: normalizeRearvyDisplayText(chat.title) ?? "Untitled",
        }));

      // Fetch projects
      let projects: Array<{ id: string; name: string }> = [];
      try {
        const projectsSnapshot = await adminDb
          .collection(COLLECTIONS.PROJECTS)
          .where("user_id", "==", user.uid)
          .where("is_archived", "==", false)
          .orderBy("created_at", "desc")
          .get();

        projects = projectsSnapshot.docs.map((doc) => {
          const data = doc.data();
          return {
            id: doc.id,
            name: normalizeRearvyDisplayText(data.name) ?? "Untitled Project",
          };
        });
      } catch (projectErr) {
        if (isFirestoreQuotaError(projectErr)) throw projectErr;
        log.warn(
          "Failed to fetch ordered projects, trying without orderBy:",
          projectErr,
        );
        // Fallback: fetch without orderBy and sort in memory
        const projectsSnapshot = await adminDb
          .collection(COLLECTIONS.PROJECTS)
          .where("user_id", "==", user.uid)
          .where("is_archived", "==", false)
          .get();

        projects = projectsSnapshot.docs
          .map((doc) => {
            const data = doc.data();
            return {
              id: doc.id,
              name: normalizeRearvyDisplayText(data.name) ?? "Untitled Project",
              createdAt:
                typeof data.created_at === "string"
                  ? data.created_at
                  : new Date().toISOString(),
            };
          })
          .sort((a, b) => {
            return (
              new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
            );
          })
          .map((project) => ({
            id: project.id,
            name: project.name,
          }));
      }

      return NextResponse.json({
        userName,
        userEmail: user.email || null,
        plan: normalizeSubscriptionPlan(profile?.plan),
        recentChats,
        projects,
      });
    } catch (dbError) {
      log.error(
        "Dashboard Firestore fetch failed, returning fallback payload:",
        dbError,
      );
      return NextResponse.json({
        userName: null,
        userEmail: user.email || null,
        plan: null,
        recentChats: [],
        projects: [],
        _fallback: true,
      });
    }
  } catch (err) {
    return handleApiError(err, "GET /api/dashboard/data", { userId });
  }
}
