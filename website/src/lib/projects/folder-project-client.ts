export const SIDEBAR_DATA_CHANGED_EVENT = "rearvy:sidebar:data-changed";

export interface ResolvedFolderProject {
  id: string;
  name: string;
  created: boolean;
}

interface ResolveFolderProjectOptions {
  folderPath: string;
  chatId?: string | null;
  getToken: () => Promise<string | null>;
  fetcher?: typeof fetch;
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

function getErrorMessage(payload: unknown, fallback: string) {
  return isRecord(payload) && typeof payload.error === "string" && payload.error.trim()
    ? payload.error
    : fallback;
}

export async function resolveFolderProjectForChat({
  folderPath,
  chatId,
  getToken,
  fetcher = fetch,
}: ResolveFolderProjectOptions): Promise<ResolvedFolderProject> {
  const token = await getToken();
  if (!token) {
    throw new Error("Sign in again before assigning a folder to this chat");
  }

  const response = await fetcher("/api/dashboard/projects/resolve-folder", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      folderPath,
      ...(chatId ? { chatId } : {}),
    }),
  });
  const payload = await readJson(response);

  if (!response.ok) {
    throw new Error(getErrorMessage(payload, "Failed to organize this folder as a project"));
  }

  const project = isRecord(payload) && isRecord(payload.project) ? payload.project : null;
  if (
    !project ||
    typeof project.id !== "string" ||
    !project.id.trim() ||
    typeof project.name !== "string" ||
    !project.name.trim()
  ) {
    throw new Error("Folder project response was invalid");
  }

  return {
    id: project.id,
    name: project.name,
    created: isRecord(payload) && payload.created === true,
  };
}

export function notifySidebarDataChanged() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(SIDEBAR_DATA_CHANGED_EVENT));
  }
}
