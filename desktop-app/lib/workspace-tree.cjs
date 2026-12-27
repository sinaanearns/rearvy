const fs = require("node:fs/promises");
const path = require("node:path");

const DEFAULT_MAX_DEPTH = 6;
const MAX_MAX_DEPTH = 12;
const DEFAULT_MAX_ENTRIES = 10_000;
const MAX_MAX_ENTRIES = 50_000;

const DEFAULT_IGNORED_DIRECTORIES = new Set([
  "node_modules",
  ".git",
  ".next",
  "dist",
  "build",
  ".turbo",
  ".venv",
  "__pycache__",
]);

function normalizeBoundedInteger(value, fallback, maximum) {
  if (!Number.isFinite(value)) {
    return fallback;
  }

  return Math.min(maximum, Math.max(0, Math.trunc(value)));
}

function normalizeTreeMaxDepth(value) {
  return normalizeBoundedInteger(value, DEFAULT_MAX_DEPTH, MAX_MAX_DEPTH);
}

function normalizeTreeMaxEntries(value) {
  return normalizeBoundedInteger(value, DEFAULT_MAX_ENTRIES, MAX_MAX_ENTRIES);
}

function compareDirectoryEntries(left, right) {
  if (left.isDirectory() !== right.isDirectory()) {
    return left.isDirectory() ? -1 : 1;
  }

  return left.name.localeCompare(right.name, undefined, { sensitivity: "base" });
}

async function buildDirectoryTree(rootPath, options = {}) {
  if (typeof rootPath !== "string" || !rootPath.trim()) {
    throw new TypeError("A workspace root path is required.");
  }

  const resolvedRoot = path.resolve(rootPath);
  const maxDepth = normalizeTreeMaxDepth(options.maxDepth);
  const state = {
    entriesVisited: 0,
    maxEntries: normalizeTreeMaxEntries(options.maxEntries),
  };

  const targetStat = await fs.lstat(resolvedRoot);
  const name = path.basename(resolvedRoot);

  if (targetStat.isSymbolicLink()) {
    throw new Error("Symbolic links cannot be used as a workspace root.");
  }

  if (!targetStat.isDirectory()) {
    return {
      name,
      path: resolvedRoot,
      isDirectory: false,
      size: targetStat.size,
      mtime: targetStat.mtime.toISOString(),
      extension: path.extname(name).toLowerCase(),
    };
  }

  return visitDirectory(
    resolvedRoot,
    name,
    0,
    maxDepth,
    state,
    true,
    targetStat.mtime.toISOString(),
  );
}

async function visitDirectory(
  targetPath,
  name,
  currentDepth,
  maxDepth,
  state,
  isRoot = false,
  mtime,
) {
  const node = {
    name,
    path: targetPath,
    isDirectory: true,
    children: [],
  };
  if (mtime) {
    node.mtime = mtime;
  }

  if (currentDepth >= maxDepth || state.entriesVisited >= state.maxEntries) {
    if (state.entriesVisited >= state.maxEntries) {
      node.isTruncated = true;
    }
    return node;
  }

  let entries;
  try {
    entries = await fs.readdir(targetPath, { withFileTypes: true });
  } catch (error) {
    if (isRoot) {
      throw error;
    }
    node.isUnreadable = true;
    return node;
  }

  entries.sort(compareDirectoryEntries);

  for (const entry of entries) {
    if (state.entriesVisited >= state.maxEntries) {
      node.isTruncated = true;
      break;
    }

    if (entry.isSymbolicLink()) {
      continue;
    }

    const normalizedName = entry.name.toLowerCase();
    if (normalizedName === ".git" && entry.isDirectory()) {
      continue;
    }

    state.entriesVisited += 1;
    const entryPath = path.join(targetPath, entry.name);

    if (entry.isDirectory() && DEFAULT_IGNORED_DIRECTORIES.has(normalizedName)) {
      node.children.push({
        name: entry.name,
        path: entryPath,
        isDirectory: true,
        isIgnored: true,
        children: [],
      });
      continue;
    }

    if (entry.isDirectory()) {
      try {
        node.children.push(
          await visitDirectory(
            entryPath,
            entry.name,
            currentDepth + 1,
            maxDepth,
            state,
          ),
        );
      } catch {
        // Directories can disappear while the tree is being built. Skip only
        // that entry so the rest of the selected folder remains visible.
      }
      continue;
    }

    if (entry.isFile()) {
      node.children.push({
        name: entry.name,
        path: entryPath,
        isDirectory: false,
        extension: path.extname(entry.name).toLowerCase(),
      });
    }
  }

  return node;
}

module.exports = {
  DEFAULT_IGNORED_DIRECTORIES,
  DEFAULT_MAX_DEPTH,
  DEFAULT_MAX_ENTRIES,
  buildDirectoryTree,
  normalizeTreeMaxDepth,
  normalizeTreeMaxEntries,
};
