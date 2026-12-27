export const workspaceModeOptions = [
  { id: "chat", label: "Chat", href: "/chat" },
  { id: "apps", label: "Apps", href: "/apps" },
] as const;

export type WorkspaceMode = (typeof workspaceModeOptions)[number]["id"];

/**
 * Routes outside both modes (Work, Insights, Library, …) leave the toggle
 * unhighlighted: marking one active there would also make it unclickable.
 */
export function getActiveWorkspaceMode(
  pathname: string | null,
  _workspaceMode: string | null
): WorkspaceMode | null {
  if (pathname?.startsWith("/apps")) {
    return "apps";
  }

  return pathname?.split("/").includes("chat") ? "chat" : null;
}
