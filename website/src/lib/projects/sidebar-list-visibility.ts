export const SIDEBAR_PREVIEW_LIMIT = 5;

export function getVisibleSidebarItems<T>(items: readonly T[], showAll: boolean): T[] {
  return showAll ? [...items] : items.slice(0, SIDEBAR_PREVIEW_LIMIT);
}
