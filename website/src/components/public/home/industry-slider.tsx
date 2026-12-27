"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

const ARROW_CLASS =
  "flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-white/[0.06] text-white transition hover:bg-white/[0.12] disabled:cursor-default disabled:opacity-30 disabled:hover:bg-white/[0.06]";

/**
 * A horizontal row of industry tiles that scrolls sideways (touch, trackpad, or
 * keyboard) and snaps to each tile, with arrow buttons that move one tile.
 */
export function IndustrySlider({ label, children }: { label: string; children: ReactNode }) {
  const track = useRef<HTMLUListElement>(null);
  const [atStart, setAtStart] = useState(true);
  const [atEnd, setAtEnd] = useState(false);

  const update = useCallback(() => {
    const el = track.current;
    if (!el) return;
    setAtStart(el.scrollLeft <= 4);
    setAtEnd(el.scrollLeft + el.clientWidth >= el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    const el = track.current;
    if (!el) return;
    update();
    el.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      el.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [update]);

  const move = (direction: 1 | -1) => {
    const el = track.current;
    if (!el) return;
    const tile = el.querySelector("li");
    const step = (tile?.getBoundingClientRect().width ?? el.clientWidth) + 20;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollBy({ left: direction * step, behavior: reduced ? "auto" : "smooth" });
  };

  return (
    <div className="mx-auto mt-12 max-w-[1180px]">
      <div className="mb-5 flex justify-end gap-2">
        <button type="button" className={ARROW_CLASS} onClick={() => move(-1)} disabled={atStart} aria-label="Previous industries">
          <ChevronLeft className="h-5 w-5" aria-hidden />
        </button>
        <button type="button" className={ARROW_CLASS} onClick={() => move(1)} disabled={atEnd} aria-label="More industries">
          <ChevronRight className="h-5 w-5" aria-hidden />
        </button>
      </div>
      <ul
        ref={track}
        aria-label={label}
        tabIndex={0}
        className="flex snap-x snap-mandatory gap-5 overflow-x-auto overscroll-x-contain pb-2 [scrollbar-width:none] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white [&::-webkit-scrollbar]:hidden"
      >
        {children}
      </ul>
    </div>
  );
}
