"use client";
"use client";

import { useEffect, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { RearvyLogo } from "@/components/brand/rearvy-logo";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { WorkCaptureGate } from "@/components/team/work-capture-gate";
import { SidebarProvider } from "@/components/layout/sidebar-provider";
import { normalizeRearvyDisplayText } from "@/lib/brand-display";
import { createClientLogger } from "@/lib/client-diagnostics";
import { startDashboardLoad } from "@/lib/dashboard-load";
import { getIdToken } from "@/lib/firebase/auth";

type DashboardData = {
  userName: string | null;
  userEmail: string | null;
  recentChats: Array<{
    id: string;
    user_id?: string;
    is_owner?: boolean;
    project_id?: string | null;
    title: string | null;
    updated_at: string | null;
    is_pinned?: boolean;
    is_group?: boolean;
  }>;
  projects: Array<{ id: string; name: string }>;
};

const log = createClientLogger("DashboardClientLayout");
const DASHBOARD_LOAD_TIMEOUT_MS = 8_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function getDashboardData(value: unknown): DashboardData | null {
  if (!isRecord(value)) {
    return null;
  }

  return {
    userName: normalizeRearvyDisplayText(value.userName),
    userEmail: typeof value.userEmail === "string" && value.userEmail.trim() ? value.userEmail : null,
    recentChats: Array.isArray(value.recentChats)
      ? value.recentChats.flatMap((chat) => {
          if (!isRecord(chat) || typeof chat.id !== "string") {
            return [];
          }

          return [{
            id: chat.id,
            ...(typeof chat.user_id === "string" ? { user_id: chat.user_id } : {}),
            ...(typeof chat.is_owner === "boolean" ? { is_owner: chat.is_owner } : {}),
            project_id:
              typeof chat.project_id === "string"
                ? chat.project_id
                : chat.project_id === null
                  ? null
                  : undefined,
            title: normalizeRearvyDisplayText(chat.title),
            updated_at: typeof chat.updated_at === "string" ? chat.updated_at : null,
            ...(typeof chat.is_pinned === "boolean" ? { is_pinned: chat.is_pinned } : {}),
            ...(typeof chat.is_group === "boolean" ? { is_group: chat.is_group } : {}),
          }];
        })
      : [],
    projects: Array.isArray(value.projects)
      ? value.projects.flatMap((project) => {
          if (!isRecord(project) || typeof project.id !== "string") {
            return [];
          }

          return [{
            id: project.id,
            name: normalizeRearvyDisplayText(project.name) ?? "Untitled Project",
          }];
        })
      : [],
  };
}

async function readDashboardData(response: Response): Promise<DashboardData | null> {
  const payload = (await response.json().catch(() => null)) as unknown;
  return getDashboardData(payload);
}

async function readErrorMessage(response: Response, fallback: string): Promise<string> {
  const payload = (await response.json().catch(() => null)) as unknown;
  if (isRecord(payload) && typeof payload.error === "string" && payload.error.trim()) {
    return payload.error;
  }

  return fallback;
}

function getFallbackDashboardData(user: { displayName?: string | null; email?: string | null }): DashboardData {
  return {
    userName: normalizeRearvyDisplayText(user.displayName),
    userEmail: user.email || null,
    recentChats: [],
    projects: [],
  };
}

function DashboardLoadingScreen() {
  return (
    <div className="grid min-h-screen place-items-center bg-background px-6 text-foreground">
      <div className="flex flex-col items-center gap-4 text-center" role="status" aria-live="polite">
        <RearvyLogo
          priority
          markSize={40}
          markClassName="h-10 w-10 rounded-[8px]"
          textClassName="text-2xl text-foreground"
        />
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-hidden="true" />
        <p className="text-sm font-medium text-muted-foreground">Loading</p>
      </div>
    </div>
  );
}

export function DashboardClientLayout({
  children,
}: {
  children: ReactNode;
}) {
  const { user, loading: authLoading } = useAuth();
  const [dashboardData, setDashboardData] = useState<DashboardData | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(true);
  const router = useRouter();
  const pathname = usePathname();
  const loginTarget = user ? null : pathname;

  useEffect(() => {
    if (authLoading) return;

    if (!user) {
      // Do not keep the dashboard loader mounted while navigation to login is
      // in flight. This is especially important in the Electron renderer,
      // where Firebase persistence can resolve after the route transition.
      setDashboardLoading(false);
      const target = loginTarget || "/chat";
      router.replace(`/login?redirect=${encodeURIComponent(target)}`);
      return;
    }

    setDashboardLoading(true);

    let sessionExpired = false;
    const tokenPromise = getIdToken().then((token) => {
      if (!token) {
        log.error("Failed to obtain auth token");
        throw new Error("Missing auth token - please sign in again");
      }
      return token;
    });

    const handleUnauthorized = async () => {
      if (sessionExpired) {
        return;
      }

      sessionExpired = true;
      log.warn("Received 401 while loading the dashboard - token may be invalid");
      await (await import("@/lib/firebase/auth")).signOut();
      router.push("/login?error=session_expired");
    };

    return startDashboardLoad({
      timeoutMs: DASHBOARD_LOAD_TIMEOUT_MS,
      load: async (signal) => {
        const token = await tokenPromise;

        const res = await fetch("/api/dashboard/data", {
          headers: {
            Authorization: `Bearer ${token}`,
          },
          cache: "no-store",
          signal,
        });

        if (!res.ok) {
          if (res.status === 401) {
            await handleUnauthorized();
            return null;
          }
          throw new Error(await readErrorMessage(res, `Failed to fetch dashboard data (${res.status})`));
        }

        const data = await readDashboardData(res);
        return data || getFallbackDashboardData(user);
      },
      onSuccess: (data) => {
        if (data) {
          setDashboardData(data);
        }
      },
      onFailure: ({ reason, error }) => {
        if (reason === "timeout") {
          log.warn(
            `Dashboard data load exceeded ${DASHBOARD_LOAD_TIMEOUT_MS}ms; showing the safe fallback.`
          );
        } else {
          log.error("Error fetching dashboard data:", error);
        }

        setDashboardData(getFallbackDashboardData(user));
      },
      onSettled: () => setDashboardLoading(false),
    });
  }, [user, authLoading, router, loginTarget]);

  if (authLoading || dashboardLoading) {
    return <DashboardLoadingScreen />;
  }

  if (!user) {
    return null;
  }

  if (!dashboardData) {
    return <div className="min-h-screen bg-background">{children}</div>;
  }

  return (
    <SidebarProvider>
      <WorkCaptureGate />
      <DashboardShell
        userName={dashboardData.userName}
        userEmail={dashboardData.userEmail}
        recentChats={dashboardData.recentChats}
        projects={dashboardData.projects}
      >
        {children}
      </DashboardShell>
    </SidebarProvider>
  );
}
