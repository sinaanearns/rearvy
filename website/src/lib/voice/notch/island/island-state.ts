/**
 * What the island itself is doing, separate from what it is showing: whether
 * the detailed panel is open, whether the “+N” list is open, and which
 * activity the user pinned. Work and approvals live elsewhere, so collapsing
 * can never stop or discard anything.
 */
export type IslandUiState = {
  expanded: boolean;
  listOpen: boolean;
  pinnedId: string | null;
  /**
   * True only when the user opened the island themselves. Only then may the
   * dock window take keyboard focus (for Escape and the arrow keys); a panel
   * that opened because Maria replied must never pull focus from the user's app.
   */
  focus: boolean;
};

export type IslandUiAction =
  /** Opens the panel without focus, for a reply the user asked for. */
  | { type: "expand" }
  | { type: "collapse" }
  | { type: "toggle" }
  | { type: "toggle-list" }
  | { type: "pin"; id: string }
  | { type: "unpin" }
  /** Escape: closes the list first, then the panel. */
  | { type: "escape" }
  /** Keeps the pin honest when activities come and go. */
  | { type: "sync"; ids: readonly string[] }
  | { type: "reset" };

export const initialIslandUiState: IslandUiState = { expanded: false, listOpen: false, pinnedId: null, focus: false };

export function islandUiReducer(state: IslandUiState, action: IslandUiAction): IslandUiState {
  switch (action.type) {
    case "expand":
      return state.expanded ? state : { ...state, expanded: true };
    case "collapse":
      return state.expanded || state.listOpen || state.focus ? { ...state, expanded: false, listOpen: false, focus: false } : state;
    case "toggle":
      return state.expanded
        ? { ...state, expanded: false, listOpen: false, focus: false }
        : { ...state, expanded: true, focus: true };
    case "toggle-list":
      return { ...state, expanded: true, listOpen: !state.listOpen, focus: true };
    case "pin":
      return { expanded: true, listOpen: false, pinnedId: action.id, focus: true };
    case "unpin":
      return state.pinnedId === null ? state : { ...state, pinnedId: null };
    case "escape":
      if (state.listOpen) return { ...state, listOpen: false };
      return state.expanded ? { ...state, expanded: false, focus: false } : state;
    case "sync": {
      const pinnedGone = state.pinnedId !== null && !action.ids.includes(state.pinnedId);
      const nothingLeft = action.ids.length === 0;
      if (!pinnedGone && !nothingLeft) return state;
      return {
        pinnedId: pinnedGone ? null : state.pinnedId,
        expanded: nothingLeft ? false : state.expanded,
        listOpen: nothingLeft ? false : state.listOpen,
        focus: nothingLeft ? false : state.focus,
      };
    }
    case "reset":
      return initialIslandUiState;
  }
}
