"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Trash2 } from "lucide-react";

import { cn } from "@/lib/utils";

const MENU_WIDTH = 220;
const MENU_HEIGHT = 48;
const EDGE = 8;

/** Where the menu opens: at the pointer, but never partly off the window. */
export function menuPosition(
  point: { x: number; y: number },
  viewport: { width: number; height: number },
  size: { width: number; height: number } = { width: MENU_WIDTH, height: MENU_HEIGHT },
) {
  return {
    left: Math.max(EDGE, Math.min(point.x, viewport.width - size.width - EDGE)),
    top: Math.max(EDGE, Math.min(point.y, viewport.height - size.height - EDGE)),
  };
}

export type SlaveMenuTarget = { id: string; name: string; isDefault: boolean };

/**
 * The right-click menu on a worker in the roster. Today it holds one action, Delete, available for every worker at any time. The menu closes on Escape, a click anywhere else, scrolling,
 * resizing or losing focus, and it takes keyboard focus so it works without a mouse (the Menu key or Shift+F10).
 */
export function SlaveContextMenu({
  target,
  point,
  onDelete,
  onClose,
}: {
  target: SlaveMenuTarget;
  point: { x: number; y: number };
  onDelete: (target: SlaveMenuTarget) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState(() =>
    typeof window === "undefined" ? { left: point.x, top: point.y } : menuPosition(point, { width: window.innerWidth, height: window.innerHeight }),
  );

  // Measure the real size once it is on screen, so a wider menu is still kept inside the window.
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    if (box) setPosition(menuPosition(point, { width: window.innerWidth, height: window.innerHeight }, { width: box.width, height: box.height }));
    ref.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [point]);

  useEffect(() => {
    const close = () => onClose();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={`Actions for ${target.name}`}
      style={{ position: "fixed", left: position.left, top: position.top, width: MENU_WIDTH }}
      className="z-50 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg"
      onContextMenu={(event) => event.preventDefault()}
    >
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          onDelete(target);
        }}
        className={cn(
          "flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          "text-destructive hover:bg-destructive/10",
        )}
      >
        <Trash2 className="size-4 shrink-0" aria-hidden />
        <span className="truncate">Delete {target.name}</span>
      </button>
    </div>
  );
}
