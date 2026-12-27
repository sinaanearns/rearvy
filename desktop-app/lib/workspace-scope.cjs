const fs = require("node:fs/promises");
const fsSync = require("node:fs");
const path = require("node:path");

const DEFAULT_WORKSPACE_SCOPE = Object.freeze({
  mode: "folder",
  path: "",
});

function normalizeWorkspaceScope(scope) {
  if (!scope || typeof scope !== "object") {
    return { ...DEFAULT_WORKSPACE_SCOPE };
  }

  const mode = scope.mode === "full-access" ? "full-access" : "folder";
  const rawPath = typeof scope.path === "string" ? scope.path.trim() : "";

  return {
    mode,
    path: rawPath ? path.resolve(rawPath) : "",
  };
}

async function loadWorkspaceScope(scopeFilePath) {
  try {
    const raw = await fs.readFile(scopeFilePath, "utf8");
    const parsed = JSON.parse(raw);
    const scope = normalizeWorkspaceScope(parsed?.scope ?? parsed);

    // A full-access grant is deliberately session-only. Only a folder that the
    // user explicitly approved is eligible to survive a desktop restart.
    if (scope.mode !== "folder" || !scope.path) {
      return { ...DEFAULT_WORKSPACE_SCOPE };
    }

    const targetStat = await fs.lstat(scope.path);
    if (!targetStat.isDirectory() || targetStat.isSymbolicLink()) {
      return { ...DEFAULT_WORKSPACE_SCOPE };
    }

    return scope;
  } catch {
    return { ...DEFAULT_WORKSPACE_SCOPE };
  }
}

async function saveWorkspaceScope(scopeFilePath, nextScope) {
  if (typeof scopeFilePath !== "string" || !scopeFilePath.trim()) {
    throw new TypeError("A workspace scope file path is required.");
  }

  const scope = normalizeWorkspaceScope(nextScope);
  await fs.mkdir(path.dirname(scopeFilePath), { recursive: true });

  if (scope.mode !== "folder" || !scope.path) {
    await fs.rm(scopeFilePath, { force: true });
    return scope;
  }

  let targetStat;
  try {
    targetStat = await fs.lstat(scope.path);
  } catch {
    throw new Error("The selected workspace scope must be a real directory.");
  }
  if (!targetStat.isDirectory() || targetStat.isSymbolicLink()) {
    throw new Error("The selected workspace scope must be a real directory.");
  }

  await fs.writeFile(
    scopeFilePath,
    `${JSON.stringify({ version: 1, scope }, null, 2)}\n`,
    { encoding: "utf8", mode: 0o600 },
  );
  return scope;
}


function isLexicallyInside(targetPath, scopePath) {
  const relative = path.relative(scopePath, targetPath);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

/**
 * Resolves symlinks and junctions on the deepest existing ancestor, so a path
 * that is about to be created still resolves. Returns null when the path
 * cannot be resolved safely — including a dangling link, which a write would
 * follow to wherever it points.
 */
function resolveRealPath(targetPath) {
  let current = path.resolve(targetPath);
  const missingSegments = [];

  for (;;) {
    try {
      const real = fsSync.realpathSync.native(current);
      return path.join(real, ...missingSegments.reverse());
    } catch (error) {
      if (error?.code !== "ENOENT" && error?.code !== "ENOTDIR") {
        return null;
      }
    }

    try {
      fsSync.lstatSync(current);
      // The entry exists but does not resolve: a dangling link.
      return null;
    } catch {
      // Genuinely missing; keep walking up.
    }

    const parent = path.dirname(current);
    if (parent === current) {
      return null;
    }
    missingSegments.push(path.basename(current));
    current = parent;
  }
}

// Shared containment check for every desktop surface that touches the user's
// files. The IPC handlers in main.cjs and the workflow executor both route
// through this so an approved folder means the same thing everywhere.
//
// The lexical check alone is not enough: file reads and writes follow links,
// so a symlink or junction inside the approved folder that points outside it
// would otherwise escape the scope. Both the lexical and the resolved path
// must be inside.
function isPathInsideScope(targetPath, scopePath) {
  if (!scopePath) {
    return false;
  }

  const normalizedTarget = path.resolve(targetPath);
  const normalizedScope = path.resolve(scopePath);
  if (!isLexicallyInside(normalizedTarget, normalizedScope)) {
    return false;
  }

  const realTarget = resolveRealPath(normalizedTarget);
  const realScope = resolveRealPath(normalizedScope);
  return Boolean(realTarget && realScope && isLexicallyInside(realTarget, realScope));
}

function assertPathInsideScope(targetPath, scope) {
  if (typeof targetPath !== "string" || !targetPath.trim()) {
    throw new Error("Path is required");
  }

  const normalizedScope = normalizeWorkspaceScope(scope);

  if (normalizedScope.mode === "full-access") {
    return;
  }

  if (!normalizedScope.path) {
    throw new Error("No desktop folder scope is selected. Choose a folder before editing files.");
  }

  if (!isPathInsideScope(targetPath, normalizedScope.path)) {
    throw new Error(`Path is outside the selected desktop scope: ${targetPath}`);
  }
}

module.exports = {
  DEFAULT_WORKSPACE_SCOPE,
  assertPathInsideScope,
  isPathInsideScope,
  loadWorkspaceScope,
  normalizeWorkspaceScope,
  saveWorkspaceScope,
};
