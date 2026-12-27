import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Finds files on the user's own computer by name, for "find that PDF" and "list
 * last year's tax returns". It is read-only and deliberately narrow:
 *
 * - it looks only inside fixed personal folders (Documents, Desktop, Downloads),
 *   never at a path the model supplies;
 * - it reads names, sizes and dates, never file contents;
 * - it skips hidden folders, symlinks and system or build folders;
 * - it stops after a time and entry budget, so a huge disk cannot stall a reply.
 */

export type LocalFileMatch = {
  name: string;
  path: string;
  isDirectory: boolean;
  sizeBytes: number | null;
  modifiedAt: string;
};

export type LocalFileSearchOptions = {
  roots: string[];
  /** Words that must all appear in the file's name or in a folder name above it. */
  query?: string;
  /** Extensions without the dot, such as "pdf". Empty means any. */
  extensions?: string[];
  modifiedAfter?: Date;
  limit?: number;
  maxDepth?: number;
  budgetMs?: number;
  maxEntries?: number;
  /** Clock for tests. */
  now?: () => number;
};

export type LocalFileSearchResult = {
  matches: LocalFileMatch[];
  /** Matches found before the limit was applied. */
  total: number;
  /** True when the scan stopped on its time or entry budget. */
  truncated: boolean;
  scanned: number;
};

const SKIP_DIRECTORY_NAMES = new Set([
  "node_modules",
  "appdata",
  "$recycle.bin",
  "system volume information",
  "__pycache__",
  "site-packages",
  "venv",
]);

export type PersonalFolder = "documents" | "desktop" | "downloads";

/** The personal folders that exist on this machine, including OneDrive-redirected ones. */
export async function resolvePersonalRoots(
  folders: readonly PersonalFolder[] = ["documents", "desktop", "downloads"],
  home: string = os.homedir(),
  oneDrive: string | null = process.env.OneDrive ?? null
): Promise<string[]> {
  const names: Record<PersonalFolder, string> = {
    documents: "Documents",
    desktop: "Desktop",
    downloads: "Downloads",
  };
  const candidates: string[] = [];
  for (const folder of folders) {
    candidates.push(path.join(/*turbopackIgnore: true*/ home, names[folder]));
    if (oneDrive) candidates.push(path.join(/*turbopackIgnore: true*/ oneDrive, names[folder]));
  }
  const roots: string[] = [];
  for (const candidate of candidates) {
    try {
      const stat = await fs.lstat(candidate);
      if (stat.isDirectory() && !stat.isSymbolicLink() && !roots.includes(candidate)) roots.push(candidate);
    } catch {
      // The folder does not exist on this machine.
    }
  }
  return roots;
}

function tokenize(query: string | undefined): string[] {
  return (query ?? "")
    .toLowerCase()
    .normalize("NFKC")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length > 0);
}

function normalizeExtensions(extensions: string[] | undefined): Set<string> {
  return new Set((extensions ?? []).map((extension) => extension.replace(/^\./, "").toLowerCase()).filter(Boolean));
}

export async function searchLocalFiles(options: LocalFileSearchOptions): Promise<LocalFileSearchResult> {
  const tokens = tokenize(options.query);
  const extensions = normalizeExtensions(options.extensions);
  const limit = Math.max(1, Math.min(options.limit ?? 25, 100));
  const maxDepth = options.maxDepth ?? 6;
  const budgetMs = options.budgetMs ?? 3500;
  const maxEntries = options.maxEntries ?? 80_000;
  const now = options.now ?? Date.now;
  const startedAt = now();
  const modifiedAfterMs = options.modifiedAfter?.getTime();

  const found: Array<LocalFileMatch & { score: number; modifiedMs: number }> = [];
  let scanned = 0;
  let truncated = false;

  const outOfBudget = () => {
    if (scanned >= maxEntries || now() - startedAt > budgetMs) {
      truncated = true;
      return true;
    }
    return false;
  };

  // Breadth first, so shallow (usually more relevant) files are seen before the
  // budget runs out in a deep tree.
  type Pending = { directory: string; relative: string; depth: number };
  const queue: Pending[] = options.roots.map((root) => ({ directory: root, relative: "", depth: 0 }));

  for (let index = 0; index < queue.length; index += 1) {
    if (outOfBudget()) break;
    const { directory, relative, depth } = queue[index];

    let entries: import("node:fs").Dirent[];
    try {
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (outOfBudget()) break;
      scanned += 1;
      if (entry.isSymbolicLink()) continue;
      const name = entry.name;
      const lower = name.toLowerCase();
      const entryRelative = relative ? `${relative}${path.sep}${name}` : name;
      const entryPath = path.join(directory, name);

      if (entry.isDirectory()) {
        if (name.startsWith(".") || SKIP_DIRECTORY_NAMES.has(lower)) continue;
        if (depth < maxDepth) queue.push({ directory: entryPath, relative: entryRelative, depth: depth + 1 });
        continue;
      }
      if (!entry.isFile() || name.startsWith(".")) continue;

      if (extensions.size > 0 && !extensions.has(path.extname(name).slice(1).toLowerCase())) continue;
      const haystack = entryRelative.toLowerCase();
      if (!tokens.every((token) => haystack.includes(token))) continue;

      let stat;
      try {
        stat = await fs.stat(entryPath);
      } catch {
        continue;
      }
      if (modifiedAfterMs !== undefined && stat.mtimeMs < modifiedAfterMs) continue;

      // Words in the file name itself count for more than words in a folder name.
      const score = tokens.reduce((total, token) => total + (lower.includes(token) ? 2 : 1), 0);
      found.push({
        name,
        path: entryPath,
        isDirectory: false,
        sizeBytes: stat.size,
        modifiedAt: new Date(stat.mtimeMs).toISOString(),
        score,
        modifiedMs: stat.mtimeMs,
      });
    }
  }

  found.sort((a, b) => b.score - a.score || b.modifiedMs - a.modifiedMs || a.name.localeCompare(b.name));
  return {
    matches: found.slice(0, limit).map(({ score: _score, modifiedMs: _modifiedMs, ...match }) => match),
    total: found.length,
    truncated,
    scanned,
  };
}

/**
 * A title for a result list. When every match sits in one folder the folder's
 * name is the best title ("2025 Tax Returns"); otherwise the query is.
 */
export function titleForMatches(matches: readonly LocalFileMatch[], query: string | undefined): string {
  if (matches.length > 0) {
    const parents = new Set(matches.map((match) => path.dirname(match.path)));
    if (parents.size === 1) return path.basename([...parents][0]) || "Files";
  }
  const clean = (query ?? "").trim();
  return clean ? `Results for “${clean.slice(0, 60)}”` : "Files";
}
