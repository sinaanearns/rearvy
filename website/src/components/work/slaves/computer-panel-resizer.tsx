"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";

const STORAGE_KEY = "rearvy.slaves.computerWidth";
export const MIN_COMPUTER_WIDTH = 320;
/** The chat (and the rail beside it) always keeps at least this much of the row. */
const MIN_REST_WIDTH = 420;
const KEY_STEP = 24;

/** Keeps a width inside what the row can give the panel without crushing the chat. */
export function clampComputerWidth(width: number, rowWidth: number) {
  const max = Math.max(MIN_COMPUTER_WIDTH, rowWidth - MIN_REST_WIDTH);
  return Math.round(Math.min(Math.max(width, MIN_COMPUTER_WIDTH), max));
}

function readStoredWidth(): number | null {
  try {
    const value = Number(window.localStorage.getItem(STORAGE_KEY));
    return Number.isFinite(value) && value >= MIN_COMPUTER_WIDTH ? value : null;
  } catch {
    return null;
  }
}

function storeWidth(width: number | null) {
  try {
    if (width === null) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, String(width));
  } catch {
    // Private windows may block storage; the width then lasts for this visit only.
  }
}

/**
 * The computer panel's width the owner chose by dragging, or null for the
 * default responsive width. Remembered in this browser only.
 */
export function useComputerPanelWidth() {
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => setWidth(readStoredWidth()), []);
  const update = useCallback((next: number | null) => {
    setWidth(next);
    storeWidth(next);
  }, []);
  return [width, update] as const;
}

/**
 * The divider between the chat and the computer. Drag it, or focus it and use
 * the arrow keys; Home/End jump to the narrowest and widest, and a double click
 * returns to the default width. Only shown where the panel sits beside the chat.
 */
export function ComputerPanelResizer({
  panelRef,
  width,
  onWidthChange,
  onDraggingChange,
}: {
  panelRef: React.RefObject<HTMLElement | null>;
  width: number | null;
  onWidthChange: (width: number | null) => void;
  onDraggingChange?: (dragging: boolean) => void;
}) {
  const drag = useRef<{ startX: number; startWidth: number; rowWidth: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const measure = useCallback(() => {
    const panel = panelRef.current;
    return {
      current: panel?.getBoundingClientRect().width ?? width ?? MIN_COMPUTER_WIDTH,
      row: panel?.parentElement?.getBoundingClientRect().width ?? window.innerWidth,
    };
  }, [panelRef, width]);

  // A narrower window can leave a stored width too wide for the chat; pull it back in.
  useEffect(() => {
    if (width === null) return;
    const fit = () => {
      const next = clampComputerWidth(width, measure().row);
      if (next !== width) onWidthChange(next);
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [width, measure, onWidthChange]);

  const setDrag = (value: boolean) => {
    setDragging(value);
    onDraggingChange?.(value);
  };

  const { current, row } = typeof window === "undefined" ? { current: 0, row: 0 } : measure();
  const max = Math.max(MIN_COMPUTER_WIDTH, row - MIN_REST_WIDTH);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize computer panel"
      aria-valuemin={MIN_COMPUTER_WIDTH}
      aria-valuemax={Math.round(max)}
      aria-valuenow={Math.round(width ?? current)}
      tabIndex={0}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        const size = measure();
        drag.current = { startX: event.clientX, startWidth: size.current, rowWidth: size.row };
        event.currentTarget.setPointerCapture(event.pointerId);
        setDrag(true);
      }}
      onPointerMove={(event) => {
        const start = drag.current;
        if (!start) return;
        // The panel is on the right: dragging left widens it.
        onWidthChange(clampComputerWidth(start.startWidth + (start.startX - event.clientX), start.rowWidth));
      }}
      onPointerUp={(event) => {
        if (!drag.current) return;
        drag.current = null;
        event.currentTarget.releasePointerCapture(event.pointerId);
        setDrag(false);
      }}
      onPointerCancel={() => {
        drag.current = null;
        setDrag(false);
      }}
      onDoubleClick={() => onWidthChange(null)}
      onKeyDown={(event) => {
        const size = measure();
        const base = width ?? size.current;
        let next: number | null = null;
        if (event.key === "ArrowLeft") next = base + KEY_STEP;
        else if (event.key === "ArrowRight") next = base - KEY_STEP;
        else if (event.key === "Home") next = MIN_COMPUTER_WIDTH;
        else if (event.key === "End") next = size.row;
        else return;
        event.preventDefault();
        onWidthChange(clampComputerWidth(next, size.row));
      }}
      className="group relative z-10 -mr-1 hidden w-2 shrink-0 cursor-col-resize touch-none select-none focus-visible:outline-none lg:block"
    >
      <span
        aria-hidden
        className={cn(
          "absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-transparent transition-colors group-hover:bg-ring/60 group-focus-visible:bg-ring",
          dragging && "bg-ring"
        )}
      />
    </div>
  );
}
