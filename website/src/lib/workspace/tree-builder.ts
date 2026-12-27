export interface WorkspaceTreeNode {
  name: string;
  path: string;
  relativePath?: string;
  isDirectory: boolean;
  size?: number;
  mtime?: string;
  extension?: string;
  isIgnored?: boolean;
  content?: string;
  category?: string;
  id?: string;
  children?: WorkspaceTreeNode[];
}

export interface WorkspaceItemLike {
  id: string;
  title: string;
  relativePath: string;
  category: string;
  content?: string;
  size?: number;
  createdAt?: string;
  updatedAt?: string;
}

/**
 * Builds a hierarchical tree from a flat list of virtual workspace items.
 */
export function buildTreeFromVirtualItems(
  items: WorkspaceItemLike[],
  rootName = "workspace"
): WorkspaceTreeNode {
  const root: WorkspaceTreeNode = {
    name: rootName,
    path: "/",
    isDirectory: true,
    children: [],
  };

  for (const item of items) {
    const rawPath = (item.relativePath || item.title || "untitled.txt").replace(/\\/g, "/");
    const parts = rawPath.split("/").filter(Boolean);
    if (parts.length === 0) continue;

    let current = root;
    let accumulatedPath = "";

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const isLast = i === parts.length - 1;
      accumulatedPath = accumulatedPath ? `${accumulatedPath}/${part}` : part;

      if (!current.children) {
        current.children = [];
      }

      let next = current.children.find((child) => child.name === part);

      if (!next) {
        const ext = isLast ? (part.includes(".") ? `.${part.split(".").pop()?.toLowerCase()}` : "") : "";
        next = {
          name: part,
          path: accumulatedPath,
          relativePath: accumulatedPath,
          isDirectory: !isLast,
          extension: ext,
          size: isLast ? item.size || (item.content ? item.content.length : 0) : undefined,
          mtime: isLast ? item.updatedAt || item.createdAt : undefined,
          content: isLast ? item.content : undefined,
          category: isLast ? item.category : undefined,
          id: isLast ? item.id : undefined,
          children: isLast ? undefined : [],
        };
        current.children.push(next);
      }

      current = next;
    }
  }

  // Sort: directories first alphabetically, then files alphabetically
  sortTreeNodeChildren(root);

  return root;
}

export function sortTreeNodeChildren(node: WorkspaceTreeNode): void {
  if (!node.children || node.children.length === 0) return;

  node.children.sort((a, b) => {
    if (a.isDirectory === b.isDirectory) {
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    }
    return a.isDirectory ? -1 : 1;
  });

  for (const child of node.children) {
    if (child.isDirectory) {
      sortTreeNodeChildren(child);
    }
  }
}

/**
 * Filter tree by query string recursively.
 */
export function filterTree(node: WorkspaceTreeNode, query: string): WorkspaceTreeNode | null {
  const cleanQuery = query.trim().toLowerCase();
  if (!cleanQuery) return node;

  const matches = node.name.toLowerCase().includes(cleanQuery);

  if (!node.isDirectory) {
    return matches ? { ...node } : null;
  }

  const filteredChildren: WorkspaceTreeNode[] = [];
  if (node.children) {
    for (const child of node.children) {
      const filteredChild = filterTree(child, cleanQuery);
      if (filteredChild) {
        filteredChildren.push(filteredChild);
      }
    }
  }

  if (matches || filteredChildren.length > 0) {
    return {
      ...node,
      children: filteredChildren,
    };
  }

  return null;
}

/**
 * Count total files in a tree.
 */
export function countFiles(node: WorkspaceTreeNode): number {
  if (!node.isDirectory) return 1;
  if (!node.children || node.children.length === 0) return 0;
  return node.children.reduce((acc, child) => acc + countFiles(child), 0);
}
