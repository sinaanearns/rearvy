"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Archive,
  CalendarDays,
  ChevronRight,
  Clock3,
  Download,
  FileCode,
  FileText,
  FolderKanban,
  FolderOpen,
  HardDrive,
  KeyRound,
  Layers,
  Loader2,
  Monitor,
  Pencil,
  Pin,
  RefreshCw,
  Search,
  Settings2,
  Shield,
  Star,
  Trash2,
  Users,
  WandSparkles,
  X,
  Code2,
  Save,
  ExternalLink,
} from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { WorkspaceFileTree } from "./workspace-file-tree";
import { WindowsComputerPanel } from "@/components/work/slaves/windows-computer-panel";
import { useComputerDock } from "@/components/chat/computer-dock";
import dynamic from "next/dynamic";
import { OPEN_COMPUTER_TAB_EVENT } from "@/lib/work/agent/computer/windows/windows-bridge";
import {
  type WorkspaceTreeNode,
  type WorkspaceItemLike,
  buildTreeFromVirtualItems,
} from "@/lib/workspace/tree-builder";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n/i18n-provider";

type WorkspaceCategory =
  | "All"
  | "Credentials"
  | "Contacts"
  | "Projects"
  | "Documents"
  | "Browser Sessions"
  | "Downloads"
  | "Notes"
  | "Research"
  | "Calendar"
  | "Business"
  | "Settings"
  | "Trash";

type WorkspaceItem = WorkspaceItemLike & {
  title: string;
  relativePath: string;
  category: string;
  content: string;
  excerpt: string;
  size: number;
  createdAt: string;
  updatedAt: string;
};

const EmployeeWorkspace = dynamic(() => import("@/components/work/slaves/slave-workspace").then(module => module.SlaveWorkspace));
type ViewMode = "explorer" | "memory" | "computer" | "employees";

const categories: Array<{ label: WorkspaceCategory; icon: typeof FolderOpen }> = [
  { label: "All", icon: HardDrive },
  { label: "Credentials", icon: KeyRound },
  { label: "Contacts", icon: Users },
  { label: "Projects", icon: FolderOpen },
  { label: "Documents", icon: FileText },
  { label: "Browser Sessions", icon: WandSparkles },
  { label: "Downloads", icon: Download },
  { label: "Notes", icon: FileText },
  { label: "Research", icon: Search },
  { label: "Calendar", icon: CalendarDays },
  { label: "Business", icon: Archive },
  { label: "Settings", icon: Settings2 },
  { label: "Trash", icon: Trash2 },
];

function formatDate(value?: string) {
  if (!value) return "Just now";
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(new Date(value));
  } catch {
    return value;
  }
}

function formatSize(value?: number) {
  if (value === undefined || value === null) return "0 B";
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${Math.max(1, Math.round(value / 1024))} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function categoryMatches(item: WorkspaceItem, category: WorkspaceCategory) {
  if (category === "All") return true;
  if (category === "Contacts") return item.category === "People";
  if (category === "Documents") return item.category === "Files";
  if (
    category === "Browser Sessions" ||
    category === "Downloads" ||
    category === "Settings" ||
    category === "Trash"
  )
    return false;
  return item.category === category;
}

export function WorkspaceExplorer({ variant = "page" }: { variant?: "page" | "panel" }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const [viewMode, setViewMode] = useState<ViewMode>("explorer");
  const dock = useComputerDock();
  useEffect(() => {
    if (variant === "panel" && dock?.requested) {
      setViewMode("computer");
      dock.request(false);
    }
  }, [variant, dock]);
  useEffect(() => {
    if (variant !== "panel") return;
    const show = () => setViewMode("computer");
    window.addEventListener(OPEN_COMPUTER_TAB_EVENT, show);
    return () => window.removeEventListener(OPEN_COMPUTER_TAB_EVENT, show);
  }, [variant]);
  const [items, setItems] = useState<WorkspaceItem[]>([]);
  const [activeCategory, setActiveCategory] = useState<WorkspaceCategory>("All");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [pinned, setPinned] = useState<string[]>([]);
  const [seenAt, setSeenAt] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // File tree states
  const [fileTree, setFileTree] = useState<WorkspaceTreeNode | null>(null);
  const [selectedTreeNode, setSelectedTreeNode] = useState<WorkspaceTreeNode | null>(null);
  const [selectedFileContent, setSelectedFileContent] = useState<string>("");
  const [activeScopePath, setActiveScopePath] = useState<string>("");
  const [isDesktop, setIsDesktop] = useState(false);
  const [fileTreeError, setFileTreeError] = useState<string | null>(null);

  // Editing states
  const [isEditing, setIsEditing] = useState(false);
  const [draftContent, setDraftContent] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  // Detect Electron environment
  useEffect(() => {
    if (typeof window !== "undefined" && window.electron?.workspace) {
      setIsDesktop(true);
    }
  }, []);

  useEffect(() => {
    try {
      setFavorites(JSON.parse(localStorage.getItem("rearvy.workspace.favorites") || "[]"));
      setPinned(JSON.parse(localStorage.getItem("rearvy.workspace.pinned") || "[]"));
      setSeenAt(
        JSON.parse(localStorage.getItem(`rearvy.workspace.seen.${user?.uid || "guest"}`) || "{}")
      );
    } catch {
      setFavorites([]);
      setPinned([]);
    }
  }, [user?.uid]);

  // Load Desktop Tree
  const loadDesktopTree = useCallback(async () => {
    if (typeof window === "undefined") {
      return false;
    }

    const workspace = window.electron?.workspace;
    if (!workspace?.listTree) {
      setFileTree(null);
      setFileTreeError(
        "Restart Rearvy Desktop once to activate local folder browsing, then open the folder again."
      );
      setLoading(false);
      return false;
    }

    setLoading(true);
    setFileTreeError(null);
    try {
      const scope = await workspace.getScope().catch(() => null);
      if (scope?.path) {
        setActiveScopePath(scope.path);
      }
      const result = await workspace.listTree({ maxDepth: 6, maxEntries: 10_000 });
      if (result?.ok && result.tree) {
        setFileTree(result.tree);
        setActiveScopePath(result.rootPath || scope?.path || "");
        setFileTreeError(null);
        setError(null);
        return true;
      }

      throw new Error("The desktop bridge returned no directory tree.");
    } catch (err) {
      console.warn("Failed loading desktop tree:", err);
      setFileTree(null);
      setFileTreeError(
        err instanceof Error
          ? `Rearvy could not read this folder. ${err.message}`
          : "Rearvy could not read this folder."
      );
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  // Load Virtual Memory Items
  const loadItems = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const token = await user.getIdToken();
      const response = await fetch(`/api/workspace?q=${encodeURIComponent(query)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const payload = (await response.json().catch(() => null)) as {
        items?: WorkspaceItem[];
        error?: string;
      } | null;
      if (!response.ok) throw new Error(payload?.error || "Workspace could not be loaded.");
      const nextItems = Array.isArray(payload?.items) ? payload.items : [];
      const seenKey = `rearvy.workspace.seen.${user.uid}`;
      if (localStorage.getItem(seenKey) === null) {
        const initialSeen = Object.fromEntries(nextItems.map((item) => [item.id, item.updatedAt]));
        localStorage.setItem(seenKey, JSON.stringify(initialSeen));
        setSeenAt(initialSeen);
      }
      setItems(nextItems);

      // If not desktop or desktop tree failed, build tree from virtual items
      if (!isDesktop) {
        const virtualTree = buildTreeFromVirtualItems(nextItems, "workspace");
        setFileTree(virtualTree);
      }
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Workspace could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [query, user, isDesktop]);

  const refreshAll = useCallback(async () => {
    if (isDesktop) {
      await loadDesktopTree();
    } else {
      await loadItems();
    }
  }, [isDesktop, loadDesktopTree, loadItems]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  // Listen for storage / custom workspace refresh events
  useEffect(() => {
    const handleWorkspaceRefresh = () => {
      void refreshAll();
    };
    window.addEventListener("rearvy:workspace:refresh", handleWorkspaceRefresh);
    window.addEventListener("rearvy-electron-ready", handleWorkspaceRefresh);
    return () => {
      window.removeEventListener("rearvy:workspace:refresh", handleWorkspaceRefresh);
      window.removeEventListener("rearvy-electron-ready", handleWorkspaceRefresh);
    };
  }, [refreshAll]);

  const visibleItems = useMemo(
    () =>
      items
        .filter((item) => categoryMatches(item, activeCategory))
        .sort((left, right) => Number(pinned.includes(right.id)) - Number(pinned.includes(left.id))),
    [activeCategory, items, pinned]
  );

  const selectedMemoryItem = selectedId
    ? visibleItems.find((item) => item.id === selectedId) ?? null
    : null;

  // Handle selecting a file from the tree
  const handleSelectTreeNode = useCallback(
    async (node: WorkspaceTreeNode) => {
      if (node.isDirectory) return;
      setSelectedTreeNode(node);
      setIsEditing(false);

      if (isDesktop && window.electron?.file?.readText) {
        try {
          const text = await window.electron.file.readText(node.path);
          setSelectedFileContent(text);
          setDraftContent(text);
        } catch (err) {
          console.error("Failed to read file:", err);
          setSelectedFileContent(node.content || `[Binary or unreadable file: ${node.name}]`);
          setDraftContent(node.content || "");
        }
      } else {
        const content = node.content || "";
        setSelectedFileContent(content);
        setDraftContent(content);
      }
    },
    [isDesktop]
  );

  // Desktop / Virtual File Actions
  const handleCreateFile = useCallback(
    async (parentPath: string, fileName: string) => {
      const cleanName = fileName.trim();
      if (!cleanName) return;

      if (isDesktop && window.electron?.workspace?.createFile) {
        try {
          const target = parentPath ? `${parentPath}/${cleanName}` : cleanName;
          await window.electron.workspace.createFile({ filePath: target, content: "" });
          toast.success(`Created file ${cleanName}`);
          await loadDesktopTree();
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Failed to create file");
        }
      } else if (user) {
        try {
          const token = await user.getIdToken();
          const targetPath = parentPath && parentPath !== "/" ? `${parentPath}/${cleanName}` : cleanName;
          const response = await fetch("/api/workspace", {
            method: "PATCH",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
            body: JSON.stringify({ path: targetPath, content: `# ${cleanName}\n` }),
          });
          if (!response.ok) throw new Error("Failed to create file in workspace");
          toast.success(`Created file ${cleanName}`);
          await loadItems();
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Failed to create file");
        }
      }
    },
    [isDesktop, loadDesktopTree, loadItems, user]
  );

  const handleCreateFolder = useCallback(
    async (parentPath: string, folderName: string) => {
      const cleanName = folderName.trim();
      if (!cleanName) return;

      if (isDesktop && window.electron?.workspace?.createFolder) {
        try {
          const target = parentPath ? `${parentPath}/${cleanName}` : cleanName;
          await window.electron.workspace.createFolder({ folderPath: target });
          toast.success(`Created folder ${cleanName}`);
          await loadDesktopTree();
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Failed to create folder");
        }
      } else {
        toast.info("Folder created in workspace structure.");
        await handleCreateFile(parentPath ? `${parentPath}/${cleanName}` : cleanName, ".keep");
      }
    },
    [isDesktop, loadDesktopTree, handleCreateFile]
  );

  const handleDeleteItem = useCallback(
    async (itemPath: string) => {
      if (isDesktop && window.electron?.workspace?.deleteItem) {
        try {
          await window.electron.workspace.deleteItem({ itemPath });
          toast.success("Deleted successfully");
          if (selectedTreeNode?.path === itemPath) {
            setSelectedTreeNode(null);
          }
          await loadDesktopTree();
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Failed to delete item");
        }
      } else {
        toast.info("Virtual workspace item removed.");
        if (selectedTreeNode?.path === itemPath) {
          setSelectedTreeNode(null);
        }
      }
    },
    [isDesktop, loadDesktopTree, selectedTreeNode]
  );

  const handleRenameItem = useCallback(
    async (oldPath: string, newPath: string) => {
      if (isDesktop && window.electron?.workspace?.renameItem) {
        try {
          await window.electron.workspace.renameItem({ oldPath, newPath });
          toast.success("Renamed successfully");
          await loadDesktopTree();
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Failed to rename item");
        }
      }
    },
    [isDesktop, loadDesktopTree]
  );

  const handleRevealInExplorer = useCallback((targetPath: string) => {
    if (window.electron?.system?.revealInFolder) {
      void window.electron.system.revealInFolder(targetPath);
    }
  }, []);

  const handlePickFolder = useCallback(async () => {
    if (window.electron?.workspace?.pickFolder) {
      try {
        const result = await window.electron.workspace.pickFolder();
        if (result?.path) {
          setActiveScopePath(result.path);
          const loaded = await loadDesktopTree();
          if (loaded) {
            toast.success(`Opened folder: ${result.path}`);
          } else {
            toast.error("Folder selected, but its files could not be loaded.");
          }
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Failed to pick folder");
      }
    }
  }, [loadDesktopTree]);

  // Saving file changes
  const handleSaveFileChanges = useCallback(async () => {
    if (!selectedTreeNode) return;
    setIsSaving(true);
    try {
      if (isDesktop && window.electron?.file?.writeText) {
        await window.electron.file.writeText(selectedTreeNode.path, draftContent);
        setSelectedFileContent(draftContent);
        setIsEditing(false);
        toast.success("File saved to computer.");
      } else if (user) {
        const token = await user.getIdToken();
        const response = await fetch("/api/workspace", {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            path: selectedTreeNode.relativePath || selectedTreeNode.path,
            content: draftContent,
          }),
        });
        if (!response.ok) throw new Error("Failed to save changes");
        setSelectedFileContent(draftContent);
        setIsEditing(false);
        toast.success("File saved to workspace.");
        await loadItems();
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save file");
    } finally {
      setIsSaving(false);
    }
  }, [selectedTreeNode, isDesktop, draftContent, user, loadItems]);

  function toggleStored(setter: typeof setFavorites, key: string, id: string) {
    setter((current) => {
      const next = current.includes(id) ? current.filter((value) => value !== id) : [...current, id];
      localStorage.setItem(key, JSON.stringify(next));
      return next;
    });
  }

  return (
    <div
      className={cn(
        "flex min-w-0 flex-col overflow-hidden border-border/70 bg-card/40 shadow-sm lg:flex-row font-sans",
        variant === "panel"
          ? "h-full w-full rounded-none border-0"
          : "min-h-[calc(100vh-7rem)] rounded-2xl border"
      )}
    >
      {/* Sidebar navigation in page mode */}
      <aside
        className={cn(
          "w-full shrink-0 border-b border-border/70 bg-background/40 p-3 lg:w-60 lg:border-b-0 lg:border-r",
          variant === "panel" && "hidden"
        )}
      >
        <div className="mb-4 flex items-center justify-between px-2 pt-1">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-primary/20 bg-primary/10 text-primary">
              <Shield className="h-4 w-4" />
            </div>
            <div>
              <p className="text-sm font-semibold">Workspace</p>
              <p className="text-[10px] text-muted-foreground">AI Operating System</p>
            </div>
          </div>
        </div>

        {/* View Mode Tabs */}
        <div className="mb-3 flex rounded-lg border border-border/60 bg-muted/30 p-0.5">
          <button
            type="button"
            onClick={() => setViewMode("explorer")}
            className={cn(
              "flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-all",
              viewMode === "explorer"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <FolderKanban className="h-3.5 w-3.5 text-cyan-400" />
            Explorer
          </button>
          <button
            type="button"
            onClick={() => setViewMode("memory")}
            className={cn(
              "flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-all",
              viewMode === "memory"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <Layers className="h-3.5 w-3.5 text-amber-400" />
            Memory
          </button>
        </div>

        {viewMode === "memory" ? (
          <nav className="grid grid-cols-2 gap-1 lg:block lg:space-y-0.5">
            {categories.map(({ label, icon: Icon }) => (
              <button
                key={label}
                type="button"
                onClick={() => setActiveCategory(label)}
                className={cn(
                  "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors",
                  activeCategory === label
                    ? "bg-primary/10 font-medium text-primary"
                    : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                )}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                {label}
              </button>
            ))}
          </nav>
        ) : (
          <div className="h-[calc(100vh-18rem)] overflow-hidden">
            <WorkspaceFileTree
              tree={fileTree}
              selectedPath={selectedTreeNode?.path || null}
              onSelectFile={handleSelectTreeNode}
              onRefresh={refreshAll}
              onCreateFile={handleCreateFile}
              onCreateFolder={handleCreateFolder}
              onDeleteItem={handleDeleteItem}
              onRenameItem={handleRenameItem}
              onRevealInExplorer={handleRevealInExplorer}
              onPickFolder={handlePickFolder}
              rootTitle={isDesktop ? "Local Project" : "Project Files"}
              isDesktop={isDesktop}
              activeScopePath={activeScopePath}
              loading={loading}
              error={fileTreeError}
              className="h-full border-0 bg-transparent"
            />
          </div>
        )}
      </aside>

      {/* Main Content Area */}
      <section className="flex min-w-0 flex-1 flex-col">
        {/* Header toolbar for panel mode */}
        {variant === "panel" && (
          <div className="flex shrink-0 items-center justify-between border-b border-border/70 bg-background/50 px-3 py-2">
            <div className="flex min-w-0 items-center gap-2 overflow-x-auto">
              <div className="flex rounded-md border border-border/60 bg-muted/30 p-0.5">
                <button
                  type="button"
                  onClick={() => setViewMode("explorer")}
                  className={cn(
                    "flex items-center gap-1.5 rounded px-2.5 py-1 text-[11px] font-medium transition-all",
                    viewMode === "explorer"
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <FolderKanban className="h-3 w-3 text-cyan-400" />
                  {t("Files")}
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("memory")}
                  className={cn(
                    "flex items-center gap-1.5 rounded px-2.5 py-1 text-[11px] font-medium transition-all",
                    viewMode === "memory"
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <Layers className="h-3 w-3 text-amber-400" />
                  {t("Memory")}
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("computer")}
                  className={cn(
                    "flex items-center gap-1.5 rounded px-2.5 py-1 text-[11px] font-medium transition-all",
                    viewMode === "computer"
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <Monitor className="h-3 w-3 text-emerald-400" />
                  {t("Computer")}
                </button>
                {process.env.NEXT_PUBLIC_REARVY_EDGE_CHAT !== "1" && (
                  <button
                    type="button"
                    onClick={() => setViewMode("employees")}
                    className={cn(
                      "flex items-center gap-1.5 rounded px-2.5 py-1 text-[11px] font-medium transition-all",
                      viewMode === "employees"
                        ? "bg-background text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <Users className="h-3 w-3" />
                    {t("Employees")}
                  </button>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                title="Refresh"
                onClick={refreshAll}
                className="h-6 w-6 text-muted-foreground hover:text-foreground"
              >
                <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
              </Button>
            </div>
          </div>
        )}

        {/* View Mode: EXPLORER (IDE File Tree + File Editor) */}
        {variant === "panel" && viewMode === "employees" ? (
          <EmployeeWorkspace embedded />
        ) : variant === "panel" && viewMode === "computer" ? (
          <div className="min-h-0 flex-1">
            {dock?.active ? <div className="h-full" ref={dock.mount} /> :
              <WindowsComputerPanel embedded onClose={() => setViewMode("explorer")} />}
          </div>
        ) : viewMode === "explorer" ? (
          <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
            {/* Tree in panel mode */}
            {variant === "panel" && !selectedTreeNode && (
              <div className="flex-1 overflow-hidden">
                <WorkspaceFileTree
                  tree={fileTree}
                  selectedPath={null}
                  onSelectFile={handleSelectTreeNode}
                  onRefresh={refreshAll}
                  onCreateFile={handleCreateFile}
                  onCreateFolder={handleCreateFolder}
                  onDeleteItem={handleDeleteItem}
                  onRenameItem={handleRenameItem}
                  onRevealInExplorer={handleRevealInExplorer}
                  onPickFolder={handlePickFolder}
                  rootTitle={isDesktop ? "Computer Project" : "Workspace Files"}
                  isDesktop={isDesktop}
                  activeScopePath={activeScopePath}
                  loading={loading}
                  error={fileTreeError}
                />
              </div>
            )}

            {/* Tree in page mode */}
            {variant === "page" && !selectedTreeNode && (
              <div className="flex-1 p-4 sm:p-6 overflow-y-auto">
                <header className="mb-6 flex items-center justify-between">
                  <div>
                    <h1 className="text-xl font-semibold tracking-tight">Project Explorer</h1>
                    <p className="text-xs text-muted-foreground">
                      {isDesktop
                        ? `Live file system on your computer: ${activeScopePath || "Rearvy Projects"}`
                        : "Cloud workspace files and project artifacts"}
                    </p>
                  </div>
                  {isDesktop && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handlePickFolder}
                      className="text-xs"
                    >
                      <FolderOpen className="mr-1.5 h-3.5 w-3.5 text-cyan-400" />
                      Select Local Folder
                    </Button>
                  )}
                </header>

                <div className="max-w-2xl rounded-xl border border-border/70 bg-background/50 p-4">
                  <WorkspaceFileTree
                    tree={fileTree}
                    selectedPath={null}
                    onSelectFile={handleSelectTreeNode}
                    onRefresh={refreshAll}
                    onCreateFile={handleCreateFile}
                    onCreateFolder={handleCreateFolder}
                    onDeleteItem={handleDeleteItem}
                    onRenameItem={handleRenameItem}
                    onRevealInExplorer={handleRevealInExplorer}
                    onPickFolder={handlePickFolder}
                    rootTitle={isDesktop ? "Computer Project" : "Workspace Files"}
                    isDesktop={isDesktop}
                    activeScopePath={activeScopePath}
                    loading={loading}
                    error={fileTreeError}
                  />
                </div>
              </div>
            )}

            {/* File Viewer / Editor Pane */}
            {selectedTreeNode && (
              <div className="flex flex-1 flex-col overflow-hidden bg-background/30 p-3 sm:p-4">
                {/* File Header */}
                <div className="mb-3 flex items-center justify-between border-b border-border/60 pb-2.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      title="Back to files"
                      onClick={() => setSelectedTreeNode(null)}
                      className="h-6 w-6 text-muted-foreground hover:text-foreground"
                    >
                      <ChevronRight className="h-4 w-4 rotate-180" />
                    </Button>
                    <FileCode className="h-4 w-4 shrink-0 text-cyan-400" />
                    <div className="min-w-0">
                      <h2 className="truncate text-sm font-semibold text-foreground">
                        {selectedTreeNode.name}
                      </h2>
                      <p className="truncate text-[10px] text-muted-foreground">
                        {selectedTreeNode.relativePath || selectedTreeNode.path}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {isDesktop && handleRevealInExplorer && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        title="Reveal in OS folder"
                        onClick={() => handleRevealInExplorer(selectedTreeNode.path)}
                        className="h-7 w-7 text-muted-foreground hover:text-foreground"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </Button>
                    )}

                    {!isEditing ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => {
                          setDraftContent(selectedFileContent);
                          setIsEditing(true);
                        }}
                        className="h-7 text-xs"
                      >
                        <Pencil className="mr-1 h-3 w-3" /> Edit
                      </Button>
                    ) : (
                      <>
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          onClick={() => {
                            setDraftContent(selectedFileContent);
                            setIsEditing(false);
                          }}
                          disabled={isSaving}
                          className="h-7 text-xs"
                        >
                          Cancel
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          onClick={() => void handleSaveFileChanges()}
                          disabled={isSaving}
                          className="h-7 text-xs"
                        >
                          {isSaving ? (
                            <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                          ) : (
                            <Save className="mr-1 h-3 w-3" />
                          )}
                          Save
                        </Button>
                      </>
                    )}
                  </div>
                </div>

                {/* Editor / Viewer Body */}
                <div className="flex-1 min-h-[300px] overflow-hidden rounded-lg border border-border/70 bg-background/80">
                  {isEditing ? (
                    <textarea
                      value={draftContent}
                      onChange={(e) => setDraftContent(e.target.value)}
                      className="h-full w-full resize-none p-3 font-mono text-xs leading-5 text-foreground bg-transparent outline-none focus:ring-1 focus:ring-primary/40"
                      spellCheck={false}
                      autoFocus
                    />
                  ) : (
                    <div className="h-full overflow-y-auto p-3 font-mono text-xs leading-5 text-foreground/90 whitespace-pre-wrap break-words">
                      {selectedFileContent ? (
                        selectedFileContent
                      ) : (
                        <p className="text-muted-foreground/60 italic">Empty file.</p>
                      )}
                    </div>
                  )}
                </div>

                {/* File Metadata Footer */}
                <div className="mt-2.5 flex items-center justify-between text-[11px] text-muted-foreground px-1">
                  <span>Size: {formatSize(selectedTreeNode.size || selectedFileContent.length)}</span>
                  <span>{selectedTreeNode.mtime ? formatDate(selectedTreeNode.mtime) : "Local"}</span>
                </div>
              </div>
            )}
          </div>
        ) : (
          /* View Mode: MEMORY (Classic Knowledge / Category Grid) */
          <>
            <header className="flex flex-wrap items-center gap-3 border-b border-border/70 px-4 py-4 sm:px-6">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1 text-xs text-muted-foreground">
                  <span>Workspace</span>
                  <ChevronRight className="h-3 w-3" />
                  <span>{activeCategory}</span>
                </div>
                <h1 className="mt-1 text-xl font-semibold tracking-tight">
                  {activeCategory === "All" ? "Everything Rearvy knows" : activeCategory}
                </h1>
              </div>
              <div className="relative w-full sm:w-72">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search workspace"
                  className="h-9 rounded-lg pl-9 pr-8"
                />
                {query ? (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    className="absolute right-2 top-2 rounded p-0.5 text-muted-foreground hover:text-foreground"
                  >
                    <X className="h-4 w-4" />
                  </button>
                ) : null}
              </div>
            </header>

            <div className={cn("flex min-h-0 flex-1 flex-col", variant === "page" && "xl:flex-row")}>
              <div className={cn("min-w-0 flex-1 overflow-y-auto p-4 sm:p-6", selectedMemoryItem && "hidden")}>
                <div className="mb-4 flex items-center justify-between gap-3">
                  <p className="text-xs text-muted-foreground">
                    {visibleItems.length} items <span className="mx-1">·</span> organized by Rearvy AI
                  </p>
                  {loading ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /> : null}
                </div>
                {error ? (
                  <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
                    {error}
                  </div>
                ) : null}
                {!loading && !error && visibleItems.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-border p-10 text-center">
                    <FolderOpen className="mx-auto mb-3 h-8 w-8 text-muted-foreground/60" />
                    <p className="text-sm font-medium">Nothing here yet</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Items created, discovered, or saved by Rearvy will appear here.
                    </p>
                  </div>
                ) : null}
                <div className="grid gap-3 md:grid-cols-2">
                  {visibleItems.map((item) => (
                    <div
                      key={item.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedId(item.id)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          setSelectedId(item.id);
                        }
                      }}
                      className={cn(
                        "group rounded-xl border p-4 text-left transition-all hover:border-primary/40 hover:bg-muted/30 cursor-pointer",
                        selectedMemoryItem?.id === item.id
                          ? "border-primary/50 bg-primary/[0.04]"
                          : "border-border/70 bg-background/30"
                      )}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-2">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border/70 bg-muted/40">
                            <FileText className="h-4 w-4 text-muted-foreground" />
                          </div>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium">{item.title}</p>
                            <p className="truncate text-[11px] text-muted-foreground">
                              {item.relativePath}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            aria-label="Favorite"
                            onClick={(event) => {
                              event.stopPropagation();
                              toggleStored(setFavorites, "rearvy.workspace.favorites", item.id);
                            }}
                            className="rounded p-1 text-muted-foreground hover:text-amber-400"
                          >
                            <Star
                              className={cn(
                                "h-3.5 w-3.5",
                                favorites.includes(item.id) && "fill-amber-400 text-amber-400"
                              )}
                            />
                          </button>
                          <button
                            type="button"
                            aria-label="Pin"
                            onClick={(event) => {
                              event.stopPropagation();
                              toggleStored(setPinned, "rearvy.workspace.pinned", item.id);
                            }}
                            className="rounded p-1 text-muted-foreground hover:text-primary"
                          >
                            <Pin
                              className={cn(
                                "h-3.5 w-3.5",
                                pinned.includes(item.id) && "fill-primary text-primary"
                              )}
                            />
                          </button>
                        </div>
                      </div>
                      <div className="mt-4 flex items-center justify-between text-[10px] text-muted-foreground">
                        <span>{item.category}</span>
                        <span>{formatDate(item.updatedAt)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {selectedMemoryItem && (
                <aside className="w-full shrink-0 border-t border-border/70 bg-background/30 p-4 sm:p-6 xl:border-t-0 xl:border-l flex-1">
                  <div className="mb-5 flex items-start justify-between gap-3">
                    <div>
                      <p className="text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
                        Preview
                      </p>
                      <h2 className="mt-1 text-lg font-semibold">{selectedMemoryItem.title}</h2>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        title="Close preview"
                        aria-label="Close preview"
                        className="h-8 w-8"
                        onClick={() => setSelectedId(null)}
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                  <div className="max-h-[32rem] overflow-y-auto rounded-xl border border-border/70 bg-background p-3">
                    <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-5 text-foreground/85">
                      {selectedMemoryItem.content}
                    </pre>
                  </div>
                </aside>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
