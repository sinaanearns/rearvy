"use client";

import { useCallback, useEffect, useState } from "react";
import { useSidebar } from "./sidebar-provider";
import { Sidebar } from "./sidebar";
import { WorkspaceExplorer } from "@/components/workspace/workspace-explorer";
import { ComputerDockProvider } from "@/components/chat/computer-dock";
import { WorkspaceAppsProvider } from "@/components/workspace/workspace-apps-context";
import { Topbar } from "./topbar";
import { DesktopAppBanner } from "./desktop-app-banner";
import { MiniChatWindow } from "@/components/chat/mini-chat-window";
import { cn } from "@/lib/utils";
import { usePathname } from "next/navigation";

const PANEL_WIDTH_KEY = "rearvy.sidePanelWidth";
const PANEL_DEFAULT_WIDTH = 340;
const PANEL_MIN_WIDTH = 300;
const CHAT_MIN_WIDTH = 420;

interface RecentChat {
    id: string;
    user_id?: string;
    is_owner?: boolean;
    project_id?: string | null;
    title: string | null;
    updated_at: string | null;
    is_pinned?: boolean;
    is_group?: boolean;
}

interface Project {
    id: string;
    name: string;
}

interface DashboardShellProps {
    children: React.ReactNode;
    userName: string | null;
    userEmail: string | null;
    recentChats: RecentChat[];
    projects: Project[];
}

export function DashboardShell({
    children,
    userName,
    userEmail,
    recentChats,
    projects,
}: DashboardShellProps) {
    const { isOpen, isPanelsOpen } = useSidebar();
    const pathname = usePathname();
    const isChatRoute = pathname?.split("/").includes("chat") ?? false;
    // The workers workspace is a chat-shaped screen (a rail, a conversation and
    // a live computer), so it gets the same bounded, full-height frame.
    const isWorkersRoute =
        pathname === "/work/autonomous" || (pathname?.startsWith("/work/autonomous/") ?? false);
    const isFullHeightRoute = isChatRoute || isWorkersRoute;

    // The side panel (files / memory / computer) has its own width the user can drag, so
    // its content can never push the chat out of view. The chat keeps CHAT_MIN_WIDTH.
    const [panelWidth, setPanelWidth] = useState(PANEL_DEFAULT_WIDTH);
    const sidebarWidth = isOpen ? 240 : 64;
    const clampPanelWidth = useCallback(
        (value: number) => {
            const room = (typeof window === "undefined" ? 1440 : window.innerWidth) - sidebarWidth - CHAT_MIN_WIDTH;
            return Math.round(Math.max(PANEL_MIN_WIDTH, Math.min(value, room)));
        },
        [sidebarWidth]
    );

    useEffect(() => {
        try {
            const saved = Number(window.localStorage.getItem(PANEL_WIDTH_KEY));
            if (Number.isFinite(saved) && saved > 0) setPanelWidth(saved);
        } catch {
            // Storage can be unavailable; the default width is fine.
        }
    }, []);

    // Keep the chat visible when the window or the left sidebar changes size.
    useEffect(() => {
        const onResize = () => setPanelWidth((width) => clampPanelWidth(width));
        onResize();
        window.addEventListener("resize", onResize);
        return () => window.removeEventListener("resize", onResize);
    }, [clampPanelWidth]);

    const startResize = useCallback(
        (event: React.PointerEvent<HTMLDivElement>) => {
            event.preventDefault();
            const startX = event.clientX;
            const startWidth = panelWidth;
            let latest = startWidth;
            const onMove = (move: PointerEvent) => {
                latest = clampPanelWidth(startWidth + (startX - move.clientX));
                setPanelWidth(latest);
            };
            const onUp = () => {
                window.removeEventListener("pointermove", onMove);
                window.removeEventListener("pointerup", onUp);
                document.body.style.userSelect = "";
                document.body.style.cursor = "";
                try {
                    window.localStorage.setItem(PANEL_WIDTH_KEY, String(latest));
                } catch {
                    // Not persisted; still applies for this session.
                }
            };
            document.body.style.userSelect = "none";
            document.body.style.cursor = "col-resize";
            window.addEventListener("pointermove", onMove);
            window.addEventListener("pointerup", onUp);
        },
        [panelWidth, clampPanelWidth]
    );

    // Viewport scroll lock on the full-height routes to prevent viewport overflow
    // and ensure all columns (chat, browser workspace, sidebar) are correctly 
    // bounded by the screen height.
    useEffect(() => {
        if (isFullHeightRoute) {
            const html = document.documentElement;
            const body = document.body;
            html.classList.add("overflow-hidden", "h-screen");
            body.classList.add("overflow-hidden", "h-screen");
            return () => {
                html.classList.remove("overflow-hidden", "h-screen");
                body.classList.remove("overflow-hidden", "h-screen");
            };
        }
    }, [isFullHeightRoute]);

    return (
        <ComputerDockProvider>
        <WorkspaceAppsProvider
            enabled={pathname.startsWith("/workspace")}
        >
            <div
                className={cn(
                    "overflow-x-hidden pt-[var(--promo-h,0px)]",
                    isFullHeightRoute ? "h-screen lg:h-dvh overflow-hidden" : "min-h-screen"
                )}
            >
                <DesktopAppBanner />
                <MiniChatWindow />
                <Sidebar
                    userName={userName}
                    userEmail={userEmail}
                    recentChats={recentChats}
                    projects={projects}
                />
                <div
                    className={cn(
                        "transition-[padding] duration-300 ease-in-out flex",
                        isFullHeightRoute && "h-full min-h-0 overflow-hidden",
                        isOpen ? "md:pl-60" : "md:pl-16"
                    )}
                >
                    <div
                        className={cn(
                            "flex flex-1 min-w-0 flex-col",
                            isFullHeightRoute && "min-h-0 overflow-hidden"
                        )}
                    >
                        <Topbar
                            userName={userName}
                            userEmail={userEmail}
                            recentChats={recentChats}
                            projects={projects}
                        />
                        <main
                            className={cn(
                                "flex-1",
                                isFullHeightRoute
                                    ? "flex min-h-0 overflow-hidden p-0"
                                    : "p-4 md:p-6"
                            )}
                        >
                            {children}
                        </main>
                    </div>
                    {isPanelsOpen && (
                        <div
                            style={{ width: panelWidth }}
                            className="relative hidden md:flex shrink-0 flex-col gap-0 sticky top-[var(--promo-h,0px)] h-[calc(100vh-var(--promo-h,0px))]"
                        >
                            <div
                                role="separator"
                                aria-orientation="vertical"
                                aria-label="Resize side panel"
                                tabIndex={0}
                                onPointerDown={startResize}
                                onKeyDown={(event) => {
                                    if (event.key === "ArrowLeft") setPanelWidth((w) => clampPanelWidth(w + 24));
                                    if (event.key === "ArrowRight") setPanelWidth((w) => clampPanelWidth(w - 24));
                                }}
                                className="absolute inset-y-0 left-0 z-20 w-1.5 -translate-x-1/2 cursor-col-resize touch-none bg-transparent transition-colors hover:bg-primary/40 focus-visible:bg-primary/40 focus-visible:outline-none"
                            />
                            <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
                                <WorkspaceExplorer variant="panel" />
                            </div>
                        </div>
                    )}
                </div>
            </div>
        </WorkspaceAppsProvider>
        </ComputerDockProvider>
    );
}
