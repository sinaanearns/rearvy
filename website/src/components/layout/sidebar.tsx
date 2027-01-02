"use client";

import { chatApi } from "@/lib/chat/chat-api";
import Link from "next/link";
import { useState, useEffect } from "react";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { isElectron } from "@/lib/utils/env";
import {
  ChevronDown,
  Plus,
  LogOut,
  Folder,
  MoreHorizontal,
  X,
  Bot,
  KeyRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";
import { Separator } from "@/components/ui/separator";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { signOut } from "@/lib/firebase/auth";
import {
  SidebarChatItem,
  type SidebarChatProject,
  type SidebarChatRecord,
} from "@/components/layout/sidebar-chat-item";
import { useSidebar } from "./sidebar-provider";
import { useAuth } from "@/components/auth-provider";
import { ChatHistoryMenu } from "@/components/layout/chat-history-menu";
import { useI18n } from "@/lib/i18n/i18n-provider";
import { useBusinessRole } from "@/lib/business-accounts/use-business-role";
import { normalizeRearvyDisplayText } from "@/lib/brand-display";
import { createClientLogger } from "@/lib/client-diagnostics";
import { MemoryDialog } from "@/components/chat/memory-dialog";
import { SidebarBrand } from "@/components/layout/sidebar-brand";
import { COWORKER_LABEL } from "@/lib/work/coworkers/coworker-labels";
import { SIDEBAR_DATA_CHANGED_EVENT } from "@/lib/projects/folder-project-client";
import { groupSidebarChatsByProject } from "@/lib/projects/sidebar-chat-groups";
import {
  getVisibleSidebarItems,
  SIDEBAR_PREVIEW_LIMIT,
} from "@/lib/projects/sidebar-list-visibility";

const log = createClientLogger("Sidebar");

interface SidebarProps {
  userName?: string | null;
  userEmail?: string | null;
  recentChats?: SidebarChatRecord[];
  projects?: SidebarChatProject[];
  variant?: "desktop" | "mobile";
}

interface SidebarNavLinkProps {
  href: string;
  icon?: React.ElementType;
  label: string;
  isActive: boolean;
  collapsed: boolean;
}


type SidebarMenuItem = { href: string; label: string };

// Menu entries are text only; the three-dot "More" is the menu's only icon.
const navItems: SidebarMenuItem[] = [
  { href: "/insights", label: "Insights" },
  { href: "/automations", label: "Automations" },
];

// Add secondary features here to keep them together in the three-dot menu.
const extraNavItems: SidebarMenuItem[] = [
  { href: "/library", label: "Library" },
  { href: "/meetings", label: "Meetings" },
  { href: "/developer", label: "Developer" },
];

function getTimestamp(value: string | null | undefined) {
  if (!value) {
    return 0;
  }

  return new Date(value).getTime();
}

function sortChats(chats: SidebarChatRecord[]) {
  return [...chats].sort((left, right) => {
    const pinDelta = Number(Boolean(right.is_pinned)) - Number(Boolean(left.is_pinned));
    if (pinDelta !== 0) {
      return pinDelta;
    }

    return getTimestamp(right.updated_at) - getTimestamp(left.updated_at);
  });
}

function sortProjects(projects: SidebarChatProject[]) {
  return [...projects].sort((left, right) => left.name.localeCompare(right.name));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function parseProject(value: unknown): SidebarChatProject | null {
  if (!isRecord(value) || typeof value.id !== "string" || !value.id.trim()) {
    return null;
  }

  return {
    id: value.id,
    name: normalizeRearvyDisplayText(value.name) ?? "Untitled project",
  };
}

function parseProjects(payload: unknown): SidebarChatProject[] {
  if (!isRecord(payload) || !Array.isArray(payload.projects)) {
    return [];
  }

  return payload.projects
    .map(parseProject)
    .filter((project): project is SidebarChatProject => Boolean(project));
}

function parseChat(value: unknown): SidebarChatRecord | null {
  if (!isRecord(value) || typeof value.id !== "string" || !value.id.trim()) {
    return null;
  }

  return {
    id: value.id,
    user_id: typeof value.user_id === "string" ? value.user_id : undefined,
    is_owner: typeof value.is_owner === "boolean" ? value.is_owner : undefined,
    project_id:
      typeof value.project_id === "string"
        ? value.project_id
        : value.project_id === null
          ? null
          : undefined,
    title: typeof value.title === "string" ? value.title : null,
    updated_at: typeof value.updated_at === "string" ? value.updated_at : null,
    is_pinned: typeof value.is_pinned === "boolean" ? value.is_pinned : undefined,
    is_group: typeof value.is_group === "boolean" ? value.is_group : undefined,
  };
}

function parseChats(payload: unknown): SidebarChatRecord[] {
  if (!isRecord(payload) || !Array.isArray(payload.chats)) {
    return [];
  }

  return payload.chats
    .map(parseChat)
    .filter((chat): chat is SidebarChatRecord => Boolean(chat));
}

function SidebarNavLink({
  href,
  icon: Icon,
  label,
  isActive,
  collapsed,
}: SidebarNavLinkProps) {
  const { t } = useI18n();
  const link = (
    <Link href={href}>
      <div
        className={cn(
          "flex items-center rounded-[8px] border border-transparent py-2 text-sm transition-colors",
          collapsed ? "justify-center px-2" : "gap-3 px-2",
          isActive
            ? "border-sidebar-border/70 bg-sidebar-accent text-sidebar-accent-foreground shadow-sm font-medium"
            : "text-sidebar-foreground/80 hover:border-sidebar-border/60 hover:bg-sidebar-accent/50"
        )}
      >
        {Icon ? <Icon className="h-4 w-4 shrink-0" /> : null}
        {!collapsed && <span className="whitespace-nowrap">{t(label)}</span>}
      </div>
    </Link>
  );

  if (collapsed) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>{link}</TooltipTrigger>
        <TooltipContent side="right" sideOffset={8}>
          {label}
        </TooltipContent>
      </Tooltip>
    );
  }

  return link;
}

function SidebarMoreMenu({ collapsed, pathname }: { collapsed: boolean; pathname: string }) {
  const { t } = useI18n();
  const [memoryOpen, setMemoryOpen] = useState(false);
  // Business accounts also get their assistant, and owners the team page.
  const businessRole = useBusinessRole();
  const menuItems: SidebarMenuItem[] = [
    ...extraNavItems,
    ...(businessRole === "owner" ? [{ href: "/team", label: "Team" }] : []),
  ];
  const isActive = menuItems.some((item) => pathname.startsWith(item.href));
  const trigger = (
    <DropdownMenuTrigger asChild>
      <button
        type="button"
        aria-label="More features"
        className={cn(
          "flex w-full items-center rounded-[8px] border border-transparent py-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
          collapsed ? "justify-center px-2" : "gap-3 px-2",
          isActive
            ? "border-sidebar-border/70 bg-sidebar-accent text-sidebar-accent-foreground shadow-sm font-medium"
            : "text-sidebar-foreground/80 hover:border-sidebar-border/60 hover:bg-sidebar-accent/50"
        )}
      >
        <MoreHorizontal className="h-4 w-4 shrink-0" aria-hidden="true" />
        {!collapsed && <span className="whitespace-nowrap">{t("More")}</span>}
      </button>
    </DropdownMenuTrigger>
  );

  return (
    <DropdownMenu>
      {collapsed ? (
        <Tooltip>
          <TooltipTrigger asChild>{trigger}</TooltipTrigger>
          <TooltipContent side="right" sideOffset={8}>
            {t("More features")}
          </TooltipContent>
        </Tooltip>
      ) : trigger}
      <DropdownMenuContent side={collapsed ? "right" : "bottom"} align="start" sideOffset={8} className="w-56">
        <DropdownMenuLabel>{t("More features")}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {menuItems.map(({ href, label }) => (
          <DropdownMenuItem key={href} asChild>
            <Link href={href} aria-current={pathname.startsWith(href) ? "page" : undefined}>
              {t(label)}
            </Link>
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem onSelect={() => setMemoryOpen(true)}>{t("Memory")}</DropdownMenuItem>
      </DropdownMenuContent>
      <MemoryDialog open={memoryOpen} onOpenChange={setMemoryOpen} />
    </DropdownMenu>
  );
}

interface SidebarProjectRowProps {
  project: SidebarChatProject;
  collapsed: boolean;
  isExpanded: boolean;
  isActive: boolean;
  onToggle: () => void;
  onHide: () => void;
}

function SidebarProjectRow({
  project,
  collapsed,
  isExpanded,
  isActive,
  onToggle,
  onHide,
}: SidebarProjectRowProps) {
  const folderButton = (
    <button
      type="button"
      aria-expanded={isExpanded}
      aria-label={`${isExpanded ? "Hide" : "Show"} chats for ${project.name}`}
      title={`${isExpanded ? "Hide" : "Show"} chats for ${project.name}`}
      onClick={onToggle}
      className={cn(
        "flex items-center rounded-[8px] border border-transparent py-2 text-sm transition-colors",
        collapsed ? "w-full justify-center px-2" : "min-w-0 flex-1 gap-3 px-2",
        isActive
          ? "border-sidebar-border/70 bg-sidebar-accent text-sidebar-accent-foreground shadow-sm font-medium"
          : "text-sidebar-foreground/80 hover:border-sidebar-border/60 hover:bg-sidebar-accent/50"
      )}
    >
      <Folder className="h-4 w-4 shrink-0" />
      {!collapsed && <span className="min-w-0 truncate whitespace-nowrap">{project.name}</span>}
    </button>
  );

  if (collapsed) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>{folderButton}</TooltipTrigger>
        <TooltipContent side="right" sideOffset={8}>
          {project.name}
        </TooltipContent>
      </Tooltip>
    );
  }

  return (
    <div className="flex items-center gap-1">
      {folderButton}
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={`Hide ${project.name} folder`}
            title={`Hide ${project.name} folder`}
            onClick={onHide}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-sidebar-foreground/45 transition-colors hover:bg-sidebar-accent/50 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="right" sideOffset={8}>
          Hide {project.name} folder
        </TooltipContent>
      </Tooltip>
    </div>
  );
}

export function Sidebar({
  userName,
  userEmail,
  recentChats: recentChatsProp = [],
  projects: projectsProp = [],
  variant = "desktop",
}: SidebarProps) {
  const { t } = useI18n();
  const pathname = usePathname();
  const { isOpen, setOpen } = useSidebar();
  const { user } = useAuth();
  const [showAllProjects, setShowAllProjects] = useState(false);
  const [isProjectsSectionOpen, setIsProjectsSectionOpen] = useState(false);
  const [collapsedProjectIds, setCollapsedProjectIds] = useState<string[]>([]);
  const [hiddenProjectIds, setHiddenProjectIds] = useState<string[]>([]);
  const [recentChats, setRecentChats] = useState<SidebarChatRecord[]>(() =>
    sortChats(recentChatsProp)
  );
  const [projects, setProjects] = useState<SidebarChatProject[]>(() =>
    sortProjects(projectsProp)
  );

  const displayName = normalizeRearvyDisplayText(userName) ?? normalizeRearvyDisplayText(user?.displayName) ?? "User";
  const displayEmail = userEmail ?? user?.email ?? null;
  const initials = displayName
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("") || "U";

  useEffect(() => {
    setRecentChats(sortChats(recentChatsProp));
  }, [recentChatsProp]);

  useEffect(() => {
    setProjects(sortProjects(projectsProp));
  }, [projectsProp]);

  const collapsed = variant === "desktop" && !isOpen;

  function toggleProject(projectId: string) {
    if (collapsed) {
      setOpen(true);
      return;
    }

    setCollapsedProjectIds((currentIds) =>
      currentIds.includes(projectId)
        ? currentIds.filter((currentId) => currentId !== projectId)
        : [...currentIds, projectId]
    );
  }

  function hideProject(projectId: string) {
    setHiddenProjectIds((currentIds) =>
      currentIds.includes(projectId) ? currentIds : [...currentIds, projectId]
    );
    setCollapsedProjectIds((currentIds) => currentIds.filter((currentId) => currentId !== projectId));
  }

  function restoreHiddenProjects() {
    setHiddenProjectIds([]);
  }

  useEffect(() => {
    let cancelled = false;

    async function loadData(refresh=false) {
      if (!user) return;
      try {
        const token = await user.getIdToken();
        const headers = { Authorization: `Bearer ${token}` };
        const [projectsRes, chatsRes] = await Promise.all([
          fetch(chatApi("/api/dashboard/projects"), { headers }),
          fetch(chatApi(refresh ? "/api/dashboard/chats?refresh=1" : "/api/dashboard/chats"), { headers }),
        ]);
        const [projectsPayload, chatsPayload] = await Promise.all([
          projectsRes.ok ? readJson(projectsRes) : Promise.resolve(null),
          chatsRes.ok ? readJson(chatsRes) : Promise.resolve(null),
        ]);

        if (cancelled) return;
        if (projectsRes.ok) {
          setProjects(sortProjects(parseProjects(projectsPayload)));
        }
        if (chatsRes.ok) {
          setRecentChats(sortChats(parseChats(chatsPayload)));
        }
      } catch (error) {
        if (!cancelled) {
          log.error("Error loading sidebar data:", error);
        }
      }
    }

    if (user) {
      void loadData();
    }

    const handleDataChanged = () => {
      void loadData(true);
    };
    window.addEventListener(SIDEBAR_DATA_CHANGED_EVENT, handleDataChanged);

    return () => {
      cancelled = true;
      window.removeEventListener(SIDEBAR_DATA_CHANGED_EVENT, handleDataChanged);
    };
  }, [user, pathname]);

  async function handleSignOut() {
    await signOut();
    // Use window.location.href for a full page refresh
    // In Electron, we go to /login to avoid the landing page
    window.location.href = isElectron() ? "/login" : "/";
  }

  // Shared by the collapsed rail and the expanded profile row. Opens upward,
  // since the trigger sits at the bottom of the sidebar.
  const profileMenuContent = (
    <DropdownMenuContent side="top" align="start" sideOffset={8} className="w-56">
      <DropdownMenuLabel className="min-w-0">
        <span className="block truncate text-sm font-medium">{displayName}</span>
        {displayEmail && (
          <span className="block truncate text-xs font-normal text-muted-foreground">
            {displayEmail}
          </span>
        )}
      </DropdownMenuLabel>
      <DropdownMenuSeparator />
      <DropdownMenuItem asChild>
        <Link href="/settings?tab=apikeys">
          <KeyRound className="h-4 w-4" />
          API key
        </Link>
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => void handleSignOut()}>
        <LogOut className="h-4 w-4" />
        Sign out
      </DropdownMenuItem>
    </DropdownMenuContent>
  );

  function handleChatUpdated(updatedChat: SidebarChatRecord) {
    setRecentChats((currentChats) => {
      const nextChats = currentChats.map((chat) =>
        chat.id === updatedChat.id ? { ...chat, ...updatedChat } : chat
      );
      return sortChats(nextChats);
    });
  }

  function handleChatRemoved(chatId: string) {
    setRecentChats((currentChats) => currentChats.filter((chat) => chat.id !== chatId));
  }

  function handleProjectCreated(project: SidebarChatProject) {
    setProjects((currentProjects) => {
      if (currentProjects.some((currentProject) => currentProject.id === project.id)) {
        return currentProjects;
      }

      return sortProjects([project, ...currentProjects]);
    });
  }

  const { chatsByProject } = groupSidebarChatsByProject(
    recentChats,
    projects
  );
  const hiddenProjects = projects.filter((project) => hiddenProjectIds.includes(project.id));
  const sidebarProjects = projects.filter((project) => !hiddenProjectIds.includes(project.id));
  const visibleProjects = getVisibleSidebarItems(sidebarProjects, !collapsed && showAllProjects);

  return (
    <aside
      className={cn(
        "flex flex-col border-r bg-sidebar overflow-hidden",
        variant === "desktop" &&
          "fixed bottom-0 top-[var(--promo-h,0px)] left-0 z-30 hidden md:flex transition-[width] duration-300 ease-in-out",
        variant === "desktop" && (isOpen ? "w-60" : "w-16"),
        variant === "mobile" && "w-full h-full"
      )}
    >
      <SidebarBrand collapsed={collapsed} />

      <div className="flex-1 overflow-y-auto no-scrollbar">
        <>
            {/* Main Menu */}
            <div className={cn("py-4", collapsed ? "px-1.5" : "px-2")}>
              {!collapsed && (
                <p className="px-2 mb-2 text-xs font-medium text-sidebar-foreground/50">
                  Menu
                </p>
              )}
              <div className="space-y-0.5">
                {/* Text-only links have nothing to show when collapsed; only the three dots remain. */}
                {!collapsed &&
                  navItems.map((item) => (
                    <SidebarNavLink
                      key={item.href}
                      href={item.href}
                      label={item.label}
                      isActive={pathname.startsWith(item.href)}
                      collapsed={collapsed}
                    />
                  ))}
                {collapsed && <ChatHistoryMenu collapsed={collapsed} />}
                <SidebarMoreMenu collapsed={collapsed} pathname={pathname} />
              </div>
            </div>

            {collapsed && <Separator className="mx-auto w-8" />}
        </>

        {/* Projects Section */}
        <div
          className={cn(
            collapsed
              ? "px-1.5 py-2"
              : "mx-2 my-2 rounded-[8px] border border-sidebar-border/60 bg-sidebar-accent/[0.12] p-2 shadow-sm shadow-slate-950/[0.03]"
          )}
        >
          {!collapsed && (
            <button
              type="button"
              aria-expanded={isProjectsSectionOpen}
              aria-controls="sidebar-projects-content"
              aria-label={`${isProjectsSectionOpen ? "Hide" : "Show"} projects`}
              onClick={() => setIsProjectsSectionOpen((prev) => !prev)}
              className={cn(
                "flex w-full items-center justify-between rounded-[8px] px-1 py-1 text-left text-xs font-medium text-sidebar-foreground/55 transition-colors hover:bg-sidebar-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring motion-reduce:transition-none",
                isProjectsSectionOpen && "mb-2"
              )}
            >
              <span>{t("Projects")}</span>
              <ChevronDown
                aria-hidden="true"
                className={cn(
                  "h-3.5 w-3.5 transition-transform",
                  !isProjectsSectionOpen && "-rotate-90"
                )}
              />
            </button>
          )}
          <div
            id="sidebar-projects-content"
            hidden={!isProjectsSectionOpen && !collapsed}
            className="space-y-0.5"
          >
            <SidebarNavLink
              href="/projects/new"
              icon={Plus}
              label="New project"
              isActive={false}
              collapsed={collapsed}
            />
            <div
              className={cn(
                "space-y-0.5",
                !collapsed && showAllProjects && "max-h-48 overflow-y-auto pr-1"
              )}
            >
              {visibleProjects.map((project) => {
                const projectChats = chatsByProject.get(project.id) ?? [];
                const visibleProjectChats = projectChats.slice(0, 3);
                const isProjectExpanded = !collapsed && !collapsedProjectIds.includes(project.id);

                return (
                  <div key={project.id}>
                    <SidebarProjectRow
                      project={project}
                      collapsed={collapsed}
                      isExpanded={isProjectExpanded}
                      isActive={pathname.startsWith(`/projects/${encodeURIComponent(project.id)}`)}
                      onToggle={() => toggleProject(project.id)}
                      onHide={() => hideProject(project.id)}
                    />
                    {isProjectExpanded ? (
                      <div className="ml-4 border-l border-sidebar-border/50 pl-1">
                        {visibleProjectChats.length > 0 ? (
                          visibleProjectChats.map((chat) => (
                            <SidebarChatItem
                              key={chat.id}
                              chat={chat}
                              pathname={pathname}
                              projects={projects}
                              currentUserId={user?.uid ?? null}
                              onChatUpdated={handleChatUpdated}
                              onChatRemoved={handleChatRemoved}
                              onProjectCreated={handleProjectCreated}
                            />
                          ))
                        ) : (
                          <p className="px-2 py-1 text-[11px] text-sidebar-foreground/40">
                            No chats
                          </p>
                        )}
                        {projectChats.length > visibleProjectChats.length ? (
                          <Link
                            href={`/projects/${encodeURIComponent(project.id)}`}
                            className="block rounded-[8px] px-2 py-1 text-[11px] font-medium text-sidebar-foreground/55 transition-colors hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
                          >
                            {projectChats.length - visibleProjectChats.length} more
                          </Link>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
            {sidebarProjects.length > SIDEBAR_PREVIEW_LIMIT && (
              collapsed ? (
                <SidebarNavLink
                  href="/projects"
                  icon={MoreHorizontal}
                  label="See more projects"
                  isActive={false}
                  collapsed={collapsed}
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setShowAllProjects((prev) => !prev)}
                  className="mt-2 w-full rounded-[8px] border border-transparent px-2 py-2 text-left text-xs font-medium text-sidebar-foreground/70 transition-colors hover:border-sidebar-border/60 hover:bg-sidebar-accent/50"
                >
                  {showAllProjects ? "Show less" : "Show more"}
                </button>
              )
            )}
            {!collapsed && hiddenProjects.length > 0 && (
              <button
                type="button"
                onClick={restoreHiddenProjects}
                className="mt-1 w-full rounded-[8px] border border-transparent px-2 py-2 text-left text-xs font-medium text-sidebar-foreground/55 transition-colors hover:border-sidebar-border/60 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
              >
                {hiddenProjects.length === 1
                  ? "Show hidden folder"
                  : `Show ${hiddenProjects.length} hidden folders`}
              </button>
            )}
          </div>
        </div>

        {!collapsed && <ChatHistoryMenu collapsed={collapsed} variant="section" />}
      </div>

      <div className="border-t p-2">
        <div className="mb-2">
          <SidebarNavLink
            href="/work/autonomous"
            icon={Bot}
            label={COWORKER_LABEL.plural}
            isActive={pathname.startsWith("/work/autonomous")}
            collapsed={collapsed}
          />
        </div>
        {collapsed ? (
          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-10 w-full justify-center rounded-[8px] px-2"
                  >
                    <span className="flex h-7 w-7 items-center justify-center rounded-[8px] border border-sidebar-border/70 bg-sidebar-accent text-xs font-semibold shadow-sm">
                      {initials}
                    </span>
                  </Button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={8}>
                {displayName}
              </TooltipContent>
            </Tooltip>
            {profileMenuContent}
          </DropdownMenu>
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="flex w-full items-center justify-between gap-2 rounded-[8px] border border-sidebar-border/60 bg-sidebar-accent/[0.14] px-2 py-2 text-left shadow-sm shadow-slate-950/[0.03] transition-colors hover:bg-sidebar-accent/30"
              >
                <span className="min-w-0 flex items-center gap-2">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border border-sidebar-border/70 bg-sidebar-accent text-xs font-semibold">
                    {initials}
                  </span>
                  <span className="min-w-0 block">
                    <span className="block truncate text-sm font-medium">{displayName}</span>
                    {displayEmail && (
                      <span className="block truncate text-xs text-sidebar-foreground/60">
                        {displayEmail}
                      </span>
                    )}
                  </span>
                </span>
                <MoreHorizontal className="h-4 w-4 shrink-0 text-sidebar-foreground/60" />
              </button>
            </DropdownMenuTrigger>
            {profileMenuContent}
          </DropdownMenu>
        )}
      </div>

    </aside>
  );
}
