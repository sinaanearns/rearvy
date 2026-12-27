export interface ProjectScopedChat {
  project_id?: string | null;
}

export interface ProjectReference {
  id: string;
}

export function groupSidebarChatsByProject<TChat extends ProjectScopedChat>(
  chats: TChat[],
  projects: ProjectReference[]
) {
  const projectIds = new Set(projects.map((project) => project.id));
  const chatsByProject = new Map<string, TChat[]>(
    projects.map((project) => [project.id, []])
  );
  const unassignedChats: TChat[] = [];

  for (const chat of chats) {
    const projectId = chat.project_id?.trim();
    if (!projectId || !projectIds.has(projectId)) {
      // A chat must stay visible when its project could not be loaded.
      unassignedChats.push(chat);
      continue;
    }

    chatsByProject.get(projectId)?.push(chat);
  }

  return { chatsByProject, unassignedChats };
}
