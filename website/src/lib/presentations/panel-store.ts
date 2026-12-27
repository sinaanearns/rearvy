import { useSyncExternalStore } from "react";

import type { CitationMap } from "./export";
import type { Motion } from "./templates";
import type { Deck, PresentationDirection, PresentationFile, Slide } from "./types";

/**
 * What the deck side panel shows. The chat card for a presentation publishes into this store (live progress
 * while slides are being written, then the finished deck) and the panel, mounted beside the chat, subscribes.
 * Plain module state: one deck is open at a time and nothing here is persisted.
 */
export type PanelDeck = {
  /** Identifies the tool call, so a re-render of the same card updates the panel instead of reopening it. */
  key: string;
  status: "working" | "ready";
  title: string;
  direction: PresentationDirection;
  /** The template the deck was built with, and how its slides animate in. */
  templateId: string | null;
  templateName: string | null;
  motion: Motion | null;
  /** Final order; null slides are still being written. */
  slides: Array<Slide | null>;
  message: string;
  done: number;
  total: number;
  /** Set once the deck is finished. */
  deck: Deck | null;
  citations: CitationMap;
  files: PresentationFile[];
  assumptions: string[];
  /** The owner changed slides in the panel, so downloads must be re-rendered from the edited deck. */
  edited: boolean;
};

type PanelState = { open: boolean; deck: PanelDeck | null };

let state: PanelState = { open: false, deck: null };
const listeners = new Set<() => void>();

function set(next: PanelState) {
  state = next;
  for (const listener of listeners) listener();
}

export const presentationPanel = {
  /** Shows or refreshes a deck. `open: true` also slides the panel in. */
  publish(deck: PanelDeck, options: { open?: boolean } = {}) {
    const same = state.deck?.key === deck.key;
    // Keep the owner's edits when the same finished deck is published again (for example a card re-render).
    const merged = same && state.deck?.edited && deck.status === "ready" ? state.deck : deck;
    set({ open: options.open ?? (same ? state.open : false), deck: merged });
  },
  open() {
    if (state.deck) set({ ...state, open: true });
  },
  close() {
    set({ ...state, open: false });
  },
  updateSlide(index: number, slide: Slide) {
    const current = state.deck;
    if (!current?.deck) return;
    const slides = current.deck.slides.map((existing, i) => (i === index ? slide : existing));
    set({ ...state, deck: { ...current, deck: { ...current.deck, slides }, slides, edited: true } });
  },
  getState: () => state,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

export function usePresentationPanel(): PanelState {
  return useSyncExternalStore(presentationPanel.subscribe, presentationPanel.getState, presentationPanel.getState);
}
