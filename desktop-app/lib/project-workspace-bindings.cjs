const fs = require("node:fs/promises");
const path = require("node:path");

const PROJECT_WORKSPACE_BINDINGS_VERSION = 1;
const MAX_PROJECT_WORKSPACE_BINDINGS = 250;
const MAX_BINDING_ID_LENGTH = 256;

function normalizeBindingId(value, label) {
  const normalized = typeof value === "string" ? value.trim() : "";
  if (
    !normalized ||
    normalized.length > MAX_BINDING_ID_LENGTH ||
    normalized.includes("/") ||
    /[\u0000-\u001f\u007f]/.test(normalized)
  ) {
    throw new TypeError(`${label} is invalid.`);
  }

  return normalized;
}

function normalizeProjectWorkspaceBinding(value) {
  if (!value || typeof value !== "object") {
    return null;
  }

  try {
    const userId = normalizeBindingId(value.userId, "User ID");
    const projectId = normalizeBindingId(value.projectId, "Project ID");
    const rawPath = typeof value.path === "string" ? value.path.trim() : "";
    if (!rawPath || !path.isAbsolute(rawPath)) {
      return null;
    }

    const updatedAt =
      typeof value.updatedAt === "string" && Number.isFinite(Date.parse(value.updatedAt))
        ? new Date(value.updatedAt).toISOString()
        : new Date(0).toISOString();

    return {
      userId,
      projectId,
      path: path.resolve(rawPath),
      updatedAt,
    };
  } catch {
    return null;
  }
}

async function isRealDirectory(targetPath) {
  try {
    const targetStat = await fs.lstat(targetPath);
    return targetStat.isDirectory() && !targetStat.isSymbolicLink();
  } catch {
    return false;
  }
}

function getBindingKey(binding) {
  return `${binding.userId}\0${binding.projectId}`;
}

async function loadProjectWorkspaceBindings(bindingsFilePath) {
  try {
    const raw = await fs.readFile(bindingsFilePath, "utf8");
    const parsed = JSON.parse(raw);
    const candidates = Array.isArray(parsed?.bindings)
      ? parsed.bindings.slice(0, MAX_PROJECT_WORKSPACE_BINDINGS * 2)
      : [];
    const bindings = [];
    const seenKeys = new Set();

    for (const candidate of candidates) {
      const binding = normalizeProjectWorkspaceBinding(candidate);
      if (!binding) {
        continue;
      }

      const key = getBindingKey(binding);
      if (seenKeys.has(key) || !(await isRealDirectory(binding.path))) {
        continue;
      }

      seenKeys.add(key);
      bindings.push(binding);
      if (bindings.length >= MAX_PROJECT_WORKSPACE_BINDINGS) {
        break;
      }
    }

    return bindings;
  } catch {
    return [];
  }
}

function findProjectWorkspaceBinding(bindings, userId, projectId) {
  const normalizedUserId = normalizeBindingId(userId, "User ID");
  const normalizedProjectId = normalizeBindingId(projectId, "Project ID");

  return (
    bindings.find(
      (binding) =>
        binding.userId === normalizedUserId && binding.projectId === normalizedProjectId,
    ) ?? null
  );
}

async function saveProjectWorkspaceBinding(bindingsFilePath, value) {
  if (typeof bindingsFilePath !== "string" || !bindingsFilePath.trim()) {
    throw new TypeError("A Project workspace bindings file path is required.");
  }

  const userId = normalizeBindingId(value?.userId, "User ID");
  const projectId = normalizeBindingId(value?.projectId, "Project ID");
  const rawPath = typeof value?.path === "string" ? value.path.trim() : "";
  if (!rawPath || !path.isAbsolute(rawPath)) {
    throw new TypeError("The Project workspace path must be absolute.");
  }

  const resolvedPath = path.resolve(rawPath);
  if (!(await isRealDirectory(resolvedPath))) {
    throw new Error("The Project workspace must be a real directory.");
  }

  const nextBinding = {
    userId,
    projectId,
    path: resolvedPath,
    updatedAt: new Date().toISOString(),
  };
  const existingBindings = await loadProjectWorkspaceBindings(bindingsFilePath);
  const nextKey = getBindingKey(nextBinding);
  const bindings = [
    nextBinding,
    ...existingBindings.filter((binding) => getBindingKey(binding) !== nextKey),
  ].slice(0, MAX_PROJECT_WORKSPACE_BINDINGS);

  await fs.mkdir(path.dirname(bindingsFilePath), { recursive: true });
  await fs.writeFile(
    bindingsFilePath,
    `${JSON.stringify(
      {
        version: PROJECT_WORKSPACE_BINDINGS_VERSION,
        bindings,
      },
      null,
      2,
    )}\n`,
    { encoding: "utf8", mode: 0o600 },
  );

  return { binding: nextBinding, bindings };
}

module.exports = {
  PROJECT_WORKSPACE_BINDINGS_VERSION,
  findProjectWorkspaceBinding,
  loadProjectWorkspaceBindings,
  normalizeProjectWorkspaceBinding,
  saveProjectWorkspaceBinding,
};
