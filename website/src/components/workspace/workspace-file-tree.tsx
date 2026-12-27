"use client";

import { useState, useMemo, useCallback } from "react";
import {
  ChevronRight,
  ChevronDown,
  Folder,
  FolderOpen,
  FolderPlus,
  FilePlus,
  RefreshCw,
  Search,
  FileCode,
  FileJson,
  FileText,
  FileImage,
  File,
  Code2,
  FileSpreadsheet,
  Settings,
  Trash2,
  Edit2,
  ExternalLink,
  Plus,
  X,
  Layers,
  FolderKanban,
  AlertCircle,
  Loader2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { WorkspaceTreeNode } from "@/lib/workspace/tree-builder";
import { filterTree, countFiles } from "@/lib/workspace/tree-builder";

export interface WorkspaceFileTreeProps {
  tree: WorkspaceTreeNode | null;
  selectedPath: string | null;
  onSelectFile: (node: WorkspaceTreeNode) => void;
  onRefresh?: () => void;
  onCreateFile?: (parentPath: string, fileName: string) => Promise<void>;
  onCreateFolder?: (parentPath: string, folderName: string) => Promise<void>;
  onDeleteItem?: (itemPath: string) => Promise<void>;
  onRenameItem?: (oldPath: string, newPath: string) => Promise<void>;
  onRevealInExplorer?: (path: string) => void;
  onPickFolder?: () => void;
  rootTitle?: string;
  isDesktop?: boolean;
  activeScopePath?: string;
  loading?: boolean;
  error?: string | null;
  className?: string;
}

function getFileIcon(extension?: string, name?: string) {
  const ext = (extension || "").toLowerCase();
  const lowerName = (name || "").toLowerCase();

  if (lowerName === ".env" || lowerName.startsWith(".env.")) {
    return { icon: Settings, color: "text-amber-400" };
  }
  if (lowerName === "package.json" || lowerName === "tsconfig.json") {
    return { icon: FileJson, color: "text-emerald-400" };
  }
  if (lowerName === "readme.md" || lowerName === "readme") {
    return { icon: FileText, color: "text-sky-400" };
  }

  switch (ext) {
    case ".ts":
    case ".tsx":
      return { icon: FileCode, color: "text-cyan-400" };
    case ".js":
    case ".jsx":
    case ".mjs":
    case ".cjs":
      return { icon: FileCode, color: "text-amber-400" };
    case ".py":
      return { icon: Code2, color: "text-blue-400" };
    case ".json":
      return { icon: FileJson, color: "text-amber-300" };
    case ".md":
    case ".mdx":
    case ".txt":
      return { icon: FileText, color: "text-sky-300" };
    case ".css":
    case ".scss":
    case ".sass":
      return { icon: FileCode, color: "text-pink-400" };
    case ".html":
      return { icon: FileCode, color: "text-orange-400" };
    case ".png":
    case ".jpg":
    case ".jpeg":
    case ".svg":
    case ".gif":
    case ".webp":
      return { icon: FileImage, color: "text-purple-400" };
    case ".csv":
    case ".xlsx":
      return { icon: FileSpreadsheet, color: "text-emerald-500" };
    case ".yml":
    case ".yaml":
    case ".toml":
    case ".ini":
      return { icon: Settings, color: "text-red-400" };
    default:
      return { icon: File, color: "text-muted-foreground" };
  }
}

interface TreeNodeItemProps {
  node: WorkspaceTreeNode;
  depth: number;
  selectedPath: string | null;
  expandedPaths: Set<string>;
  toggleExpand: (path: string) => void;
  onSelectFile: (node: WorkspaceTreeNode) => void;
  onOpenCreateDialog: (parentPath: string, type: "file" | "folder") => void;
  onOpenRenameDialog: (node: WorkspaceTreeNode) => void;
  onOpenDeleteDialog: (node: WorkspaceTreeNode) => void;
  onRevealInExplorer?: (path: string) => void;
}

function TreeNodeItem({
  node,
  depth,
  selectedPath,
  expandedPaths,
  toggleExpand,
  onSelectFile,
  onOpenCreateDialog,
  onOpenRenameDialog,
  onOpenDeleteDialog,
  onRevealInExplorer,
}: TreeNodeItemProps) {
  const isExpanded = expandedPaths.has(node.path);
  const isSelected = selectedPath === node.path;

  if (node.isDirectory) {
    return (
      <div className="select-none text-xs">
        <div
          role="button"
          tabIndex={0}
          onClick={() => toggleExpand(node.path)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              toggleExpand(node.path);
            }
          }}
          style={{ paddingLeft: `${Math.max(4, depth * 12 + 4)}px` }}
          className={cn(
            "group flex h-7 items-center justify-between rounded-md pr-1.5 transition-colors",
            "hover:bg-accent/40 hover:text-accent-foreground text-muted-foreground/90 font-medium cursor-pointer"
          )}
        >
          <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
            <span className="flex h-4 w-4 shrink-0 items-center justify-center text-muted-foreground/70 group-hover:text-foreground">
              {isExpanded ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
            </span>
            <span className="shrink-0 text-cyan-500/90 dark:text-cyan-400">
              {isExpanded ? (
                <FolderOpen className="h-4 w-4" />
              ) : (
                <Folder className="h-4 w-4" />
              )}
            </span>
            <span className="truncate text-xs">{node.name}</span>
          </div>

          <div
            className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              title="New file inside folder"
              onClick={() => onOpenCreateDialog(node.path, "file")}
              className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <FilePlus className="h-3 w-3" />
            </button>
            <button
              type="button"
              title="New subfolder"
              onClick={() => onOpenCreateDialog(node.path, "folder")}
              className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <FolderPlus className="h-3 w-3" />
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <span className="sr-only">Folder options</span>
                  <Edit2 className="h-2.5 w-2.5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-40 text-xs">
                <DropdownMenuItem onClick={() => onOpenRenameDialog(node)}>
                  <Edit2 className="mr-2 h-3.5 w-3.5" /> Rename
                </DropdownMenuItem>
                {onRevealInExplorer && (
                  <DropdownMenuItem onClick={() => onRevealInExplorer(node.path)}>
                    <ExternalLink className="mr-2 h-3.5 w-3.5" /> Reveal in folder
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-destructive focus:text-destructive"
                  onClick={() => onOpenDeleteDialog(node)}
                >
                  <Trash2 className="mr-2 h-3.5 w-3.5" /> Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {isExpanded && node.children && node.children.length > 0 && (
          <div className="relative border-l border-border/30 ml-2.5 pl-0.5">
            {node.children.map((child) => (
              <TreeNodeItem
                key={child.path}
                node={child}
                depth={depth + 1}
                selectedPath={selectedPath}
                expandedPaths={expandedPaths}
                toggleExpand={toggleExpand}
                onSelectFile={onSelectFile}
                onOpenCreateDialog={onOpenCreateDialog}
                onOpenRenameDialog={onOpenRenameDialog}
                onOpenDeleteDialog={onOpenDeleteDialog}
                onRevealInExplorer={onRevealInExplorer}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  const { icon: FileIconComponent, color: iconColor } = getFileIcon(
    node.extension,
    node.name
  );

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelectFile(node)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          onSelectFile(node);
        }
      }}
      style={{ paddingLeft: `${Math.max(4, depth * 12 + 16)}px` }}
      className={cn(
        "group flex h-7 items-center justify-between rounded-md pr-1.5 text-xs transition-colors cursor-pointer select-none",
        isSelected
          ? "bg-primary/15 text-primary font-semibold border-l-2 border-primary"
          : "text-foreground/80 hover:bg-accent/40 hover:text-foreground"
      )}
    >
      <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
        <FileIconComponent className={cn("h-3.5 w-3.5 shrink-0", iconColor)} />
        <span className="truncate">{node.name}</span>
      </div>

      <div
        className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100"
        onClick={(e) => e.stopPropagation()}
      >
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <Edit2 className="h-2.5 w-2.5" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-40 text-xs">
            <DropdownMenuItem onClick={() => onOpenRenameDialog(node)}>
              <Edit2 className="mr-2 h-3.5 w-3.5" /> Rename
            </DropdownMenuItem>
            {onRevealInExplorer && (
              <DropdownMenuItem onClick={() => onRevealInExplorer(node.path)}>
                <ExternalLink className="mr-2 h-3.5 w-3.5" /> Reveal in folder
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-destructive focus:text-destructive"
              onClick={() => onOpenDeleteDialog(node)}
            >
              <Trash2 className="mr-2 h-3.5 w-3.5" /> Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}

export function WorkspaceFileTree({
  tree,
  selectedPath,
  onSelectFile,
  onRefresh,
  onCreateFile,
  onCreateFolder,
  onDeleteItem,
  onRenameItem,
  onRevealInExplorer,
  onPickFolder,
  rootTitle = "Explorer",
  isDesktop = false,
  activeScopePath,
  loading = false,
  error = null,
  className,
}: WorkspaceFileTreeProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(() => {
    const initial = new Set<string>();
    if (tree?.path) initial.add(tree.path);
    if (tree?.children) {
      for (const child of tree.children) {
        if (child.isDirectory) initial.add(child.path);
      }
    }
    return initial;
  });

  // Modal dialog states
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [createType, setCreateType] = useState<"file" | "folder">("file");
  const [createParentPath, setCreateParentPath] = useState("");
  const [createName, setCreateName] = useState("");

  const [renameDialogOpen, setRenameDialogOpen] = useState(false);
  const [renameNode, setRenameNode] = useState<WorkspaceTreeNode | null>(null);
  const [renameNewName, setRenameNewName] = useState("");

  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteNode, setDeleteNode] = useState<WorkspaceTreeNode | null>(null);

  const [isSubmitting, setIsSubmitting] = useState(false);

  const toggleExpand = useCallback((path: string) => {
    setExpandedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  }, []);

  const collapseAll = useCallback(() => {
    setExpandedPaths(new Set());
  }, []);

  const expandAll = useCallback(() => {
    if (!tree) return;
    const all = new Set<string>();
    function collect(node: WorkspaceTreeNode) {
      if (node.isDirectory) {
        all.add(node.path);
        if (node.children) {
          node.children.forEach(collect);
        }
      }
    }
    collect(tree);
    setExpandedPaths(all);
  }, [tree]);

  const filteredTree = useMemo(() => {
    if (!tree) return null;
    return filterTree(tree, searchQuery);
  }, [tree, searchQuery]);

  const totalFiles = useMemo(() => {
    return tree ? countFiles(tree) : 0;
  }, [tree]);

  const handleOpenCreateDialog = (parentPath: string, type: "file" | "folder") => {
    setCreateParentPath(parentPath);
    setCreateType(type);
    setCreateName("");
    setCreateDialogOpen(true);
  };

  const handleConfirmCreate = async () => {
    const name = createName.trim();
    if (!name) return;
    setIsSubmitting(true);
    try {
      if (createType === "file" && onCreateFile) {
        await onCreateFile(createParentPath, name);
      } else if (createType === "folder" && onCreateFolder) {
        await onCreateFolder(createParentPath, name);
      }
      setCreateDialogOpen(false);
      setCreateName("");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOpenRenameDialog = (node: WorkspaceTreeNode) => {
    setRenameNode(node);
    setRenameNewName(node.name);
    setRenameDialogOpen(true);
  };

  const handleConfirmRename = async () => {
    if (!renameNode || !renameNewName.trim() || !onRenameItem) return;
    setIsSubmitting(true);
    try {
      const parts = renameNode.path.split(/[\\/]/);
      parts.pop();
      const parentDir = parts.join("/");
      const newPath = parentDir ? `${parentDir}/${renameNewName.trim()}` : renameNewName.trim();
      await onRenameItem(renameNode.path, newPath);
      setRenameDialogOpen(false);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOpenDeleteDialog = (node: WorkspaceTreeNode) => {
    setDeleteNode(node);
    setDeleteDialogOpen(true);
  };

  const handleConfirmDelete = async () => {
    if (!deleteNode || !onDeleteItem) return;
    setIsSubmitting(true);
    try {
      await onDeleteItem(deleteNode.path);
      setDeleteDialogOpen(false);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className={cn("flex h-full flex-col bg-background/60 font-sans", className)}>
      {/* Explorer Top Toolbar */}
      <div className="flex shrink-0 items-center justify-between border-b border-border/70 px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <FolderKanban className="h-4 w-4 shrink-0 text-primary" />
          <span className="truncate text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {rootTitle}
          </span>
          <span className="rounded-full bg-muted px-1.5 py-0.2 text-[10px] text-muted-foreground font-mono">
            {totalFiles}
          </span>
        </div>

        <div className="flex items-center gap-0.5">
          {onCreateFile && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              title="New file"
              onClick={() => handleOpenCreateDialog(tree?.path || "", "file")}
              className="h-6 w-6 rounded text-muted-foreground hover:text-foreground"
            >
              <FilePlus className="h-3.5 w-3.5" />
            </Button>
          )}
          {onCreateFolder && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              title="New folder"
              onClick={() => handleOpenCreateDialog(tree?.path || "", "folder")}
              className="h-6 w-6 rounded text-muted-foreground hover:text-foreground"
            >
              <FolderPlus className="h-3.5 w-3.5" />
            </Button>
          )}
          {onRefresh && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              title="Refresh files"
              onClick={onRefresh}
              className="h-6 w-6 rounded text-muted-foreground hover:text-foreground"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            title="Collapse all"
            onClick={collapseAll}
            className="h-6 w-6 rounded text-muted-foreground hover:text-foreground"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </Button>
          {isDesktop && onPickFolder && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              title="Open folder on computer"
              onClick={onPickFolder}
              className="h-6 w-6 rounded text-muted-foreground hover:text-foreground"
            >
              <FolderOpen className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </div>

      {/* Scope / Location pill if on desktop */}
      {isDesktop && activeScopePath && (
        <div className="flex items-center justify-between border-b border-border/40 bg-muted/20 px-3 py-1 text-[11px] text-muted-foreground">
          <span className="truncate max-w-[220px]" title={activeScopePath}>
            {activeScopePath}
          </span>
          {onRevealInExplorer && (
            <button
              type="button"
              onClick={() => onRevealInExplorer(activeScopePath)}
              title="Reveal in OS Explorer"
              className="ml-2 hover:text-foreground shrink-0"
            >
              <ExternalLink className="h-3 w-3" />
            </button>
          )}
        </div>
      )}

      {/* Quick Search */}
      <div className="px-2 py-1.5 border-b border-border/50">
        <div className="relative">
          <Search className="absolute left-2 top-2 h-3.5 w-3.5 text-muted-foreground/60" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search files..."
            className="h-7 rounded-md pl-7 pr-6 text-xs bg-background/50 border-border/60"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="absolute right-1.5 top-1.5 rounded p-0.5 text-muted-foreground hover:text-foreground"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Tree Content */}
      <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5 no-scrollbar">
        {loading && !tree ? (
          <div className="flex flex-col items-center justify-center p-8 text-center text-muted-foreground">
            <Loader2 className="mb-2 h-6 w-6 animate-spin text-primary/70" />
            <p className="text-xs font-medium">Loading folder files...</p>
          </div>
        ) : error ? (
          <div className="m-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-destructive">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <p className="text-[11px] leading-relaxed">{error}</p>
            </div>
          </div>
        ) : !filteredTree || (filteredTree.children && filteredTree.children.length === 0) ? (
          <div className="flex flex-col items-center justify-center p-8 text-center text-muted-foreground">
            <FolderOpen className="mb-2 h-8 w-8 text-muted-foreground/40" />
            <p className="text-xs font-medium">
              {searchQuery ? "No matching files" : "No files yet"}
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground/70 max-w-[180px]">
              {searchQuery
                ? "Try another file or folder name."
                : isDesktop
                  ? "Choose a folder on your computer or create a new file."
                  : "Create files or continue a chat as a new project to populate this tree."}
            </p>
            {onCreateFile && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => handleOpenCreateDialog(tree?.path || "", "file")}
                className="mt-3 text-xs"
              >
                <Plus className="mr-1 h-3 w-3" /> New File
              </Button>
            )}
          </div>
        ) : (
          filteredTree.children?.map((child) => (
            <TreeNodeItem
              key={child.path}
              node={child}
              depth={0}
              selectedPath={selectedPath}
              expandedPaths={expandedPaths}
              toggleExpand={toggleExpand}
              onSelectFile={onSelectFile}
              onOpenCreateDialog={handleOpenCreateDialog}
              onOpenRenameDialog={handleOpenRenameDialog}
              onOpenDeleteDialog={handleOpenDeleteDialog}
              onRevealInExplorer={onRevealInExplorer}
            />
          ))
        )}
      </div>

      {/* Create Dialog */}
      <Dialog open={createDialogOpen} onOpenChange={setCreateDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {createType === "file" ? "Create New File" : "Create New Folder"}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Input
              value={createName}
              onChange={(e) => setCreateName(e.target.value)}
              placeholder={createType === "file" ? "index.ts or notes.md" : "src or components"}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleConfirmCreate();
              }}
              autoFocus
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setCreateDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => void handleConfirmCreate()}
              disabled={isSubmitting || !createName.trim()}
            >
              Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Rename Dialog */}
      <Dialog open={renameDialogOpen} onOpenChange={setRenameDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Rename Item</DialogTitle>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Input
              value={renameNewName}
              onChange={(e) => setRenameNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleConfirmRename();
              }}
              autoFocus
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setRenameDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => void handleConfirmRename()}
              disabled={isSubmitting || !renameNewName.trim()}
            >
              Rename
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Dialog */}
      <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete {deleteNode?.isDirectory ? "Folder" : "File"}</DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground">
            Are you sure you want to delete <span className="font-semibold text-foreground">{deleteNode?.name}</span>? This cannot be undone.
          </p>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeleteDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => void handleConfirmDelete()}
              disabled={isSubmitting}
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
