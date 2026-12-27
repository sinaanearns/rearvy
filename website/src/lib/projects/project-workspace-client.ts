import {
  DEFAULT_DESKTOP_WORKSPACE_SCOPE,
  normalizeDesktopWorkspaceScope,
  type DesktopWorkspaceScope,
} from "@/lib/chat/permissions";

export type ProjectWorkspaceActivationStatus =
  | "activated"
  | "unbound"
  | "unavailable"
  | "unsupported"
  | "global";

export interface ProjectWorkspaceActivation {
  projectId: string | null;
  scope: DesktopWorkspaceScope;
  status: ProjectWorkspaceActivationStatus;
}

export interface DesktopProjectWorkspaceBridge {
  getScope?: () => Promise<DesktopWorkspaceScope>;
  setScope?: (scope: DesktopWorkspaceScope) => Promise<DesktopWorkspaceScope>;
  activateProjectFolder?: (payload: {
    userId: string;
    projectId: string;
  }) => Promise<unknown>;
  bindProjectFolder?: (payload: {
    userId: string;
    projectId: string;
    path: string;
  }) => Promise<unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function emptyScope(): DesktopWorkspaceScope {
  return { ...DEFAULT_DESKTOP_WORKSPACE_SCOPE };
}

function parseActivation(
  value: unknown,
  expectedProjectId: string
): ProjectWorkspaceActivation {
  if (!isRecord(value) || value.projectId !== expectedProjectId) {
    throw new Error("Desktop returned an invalid Project workspace binding");
  }

  const status = value.status;
  if (status !== "activated" && status !== "unbound" && status !== "unavailable") {
    throw new Error("Desktop returned an invalid Project workspace status");
  }

  if (status !== "activated") {
    return {
      projectId: expectedProjectId,
      scope: emptyScope(),
      status,
    };
  }

  const scope = normalizeDesktopWorkspaceScope(value.scope);
  if (!scope.path.trim()) {
    throw new Error("Desktop returned an empty Project workspace folder");
  }

  return {
    projectId: expectedProjectId,
    scope,
    status,
  };
}

export async function resolveProjectWorkspaceScope({
  workspace,
  userId,
  projectId,
}: {
  workspace: DesktopProjectWorkspaceBridge;
  userId?: string | null;
  projectId?: string | null;
}): Promise<ProjectWorkspaceActivation> {
  if (!projectId) {
    const scope = workspace.getScope
      ? normalizeDesktopWorkspaceScope(await workspace.getScope())
      : emptyScope();
    return { projectId: null, scope, status: "global" };
  }

  if (!userId) {
    return { projectId, scope: emptyScope(), status: "unbound" };
  }

  if (workspace.activateProjectFolder) {
    return parseActivation(
      await workspace.activateProjectFolder({ userId, projectId }),
      projectId
    );
  }

  // An older desktop bridge cannot safely prove that the global folder belongs
  // to this Project. Clear it instead of showing or using another Project's path.
  if (workspace.setScope) {
    await workspace.setScope(emptyScope());
  }
  return { projectId, scope: emptyScope(), status: "unsupported" };
}

export async function bindProjectWorkspaceFolder({
  workspace,
  userId,
  projectId,
  path,
}: {
  workspace: DesktopProjectWorkspaceBridge;
  userId: string;
  projectId: string;
  path: string;
}): Promise<ProjectWorkspaceActivation> {
  if (!workspace.bindProjectFolder) {
    return {
      projectId,
      scope: normalizeDesktopWorkspaceScope({ mode: "folder", path }),
      status: "activated",
    };
  }

  return parseActivation(
    await workspace.bindProjectFolder({ userId, projectId, path }),
    projectId
  );
}
