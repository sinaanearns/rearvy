import { createHash } from "node:crypto";
import path from "node:path";

const MAX_FOLDER_PATH_LENGTH = 4_096;
const MAX_PROJECT_NAME_LENGTH = 120;

export interface FolderProjectIdentity {
  canonicalPath: string;
  folderName: string;
  projectId: string;
  workspaceKey: string;
}

export interface FolderProjectCandidate {
  id: string;
  name?: unknown;
  is_archived?: unknown;
  workspace_key?: unknown;
}

function cleanFolderName(value: string) {
  const cleaned = value
    .normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim();

  return cleaned.slice(0, MAX_PROJECT_NAME_LENGTH) || "Local workspace";
}

function isWindowsAbsolutePath(value: string) {
  return path.win32.isAbsolute(value) || /^\\\\\?\\/.test(value);
}

function normalizeWindowsPath(value: string) {
  const normalized = path.win32.normalize(value.replaceAll("/", "\\"));
  const root = path.win32.parse(normalized).root;
  const withoutTrailingSeparators =
    normalized.length > root.length ? normalized.replace(/\\+$/g, "") : normalized;

  return {
    canonicalPath: withoutTrailingSeparators.toLocaleLowerCase("en-US"),
    folderName: cleanFolderName(
      path.win32.basename(withoutTrailingSeparators) || root.replace(/[\\/:]+/g, " ")
    ),
  };
}

function normalizePosixPath(value: string) {
  const normalized = path.posix.normalize(value);
  const withoutTrailingSeparators =
    normalized.length > 1 ? normalized.replace(/\/+$/g, "") : normalized;

  return {
    canonicalPath: withoutTrailingSeparators,
    folderName: cleanFolderName(path.posix.basename(withoutTrailingSeparators)),
  };
}

export function buildFolderProjectIdentity(
  userId: string,
  rawFolderPath: string
): FolderProjectIdentity {
  const normalizedUserId = userId.trim();
  const folderPath = rawFolderPath.trim();

  if (!normalizedUserId) {
    throw new Error("A user is required to assign a folder project");
  }

  if (!folderPath) {
    throw new Error("Folder path is required");
  }

  if (folderPath.length > MAX_FOLDER_PATH_LENGTH) {
    throw new Error("Folder path is too long");
  }

  const normalized = isWindowsAbsolutePath(folderPath)
    ? normalizeWindowsPath(folderPath)
    : path.posix.isAbsolute(folderPath)
      ? normalizePosixPath(folderPath)
      : null;

  if (!normalized) {
    throw new Error("Folder path must be absolute");
  }

  const workspaceKey = createHash("sha256")
    .update(normalizedUserId)
    .update("\0")
    .update(normalized.canonicalPath)
    .digest("hex");

  return {
    ...normalized,
    workspaceKey,
    projectId: `folder_${workspaceKey.slice(0, 40)}`,
  };
}

function normalizeProjectName(value: unknown) {
  return typeof value === "string"
    ? value.normalize("NFKC").trim().toLocaleLowerCase("en-US")
    : "";
}

/**
 * Reuses an exact folder binding first. For older/manual projects without a
 * binding, a unique exact name match is safe to adopt. Ambiguous names always
 * fall back to the deterministic folder project instead of guessing.
 */
export function selectFolderProjectCandidate(
  projects: FolderProjectCandidate[],
  identity: Pick<FolderProjectIdentity, "folderName" | "workspaceKey">
) {
  const activeProjects = projects.filter(
    (project) => project.is_archived !== true && project.id.trim()
  );
  const boundMatch = activeProjects
    .filter((project) => project.workspace_key === identity.workspaceKey)
    .sort((left, right) => left.id.localeCompare(right.id))[0];

  if (boundMatch) {
    return boundMatch;
  }

  const expectedName = normalizeProjectName(identity.folderName);
  const unboundNameMatches = activeProjects.filter(
    (project) =>
      (project.workspace_key == null || project.workspace_key === "") &&
      normalizeProjectName(project.name) === expectedName
  );

  return unboundNameMatches.length === 1 ? unboundNameMatches[0] : null;
}
