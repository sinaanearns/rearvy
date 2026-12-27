import type React from "react";

import { cn } from "@/lib/utils";
import type { CoworkerState } from "@/lib/work/coworkers/coworker-status";

/** A small, stable hash so a seed always draws the same picture. */
function hash(seed: string) {
  let value = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    value ^= seed.charCodeAt(index);
    value = Math.imul(value, 16777619);
  }
  return value >>> 0;
}

function pick(seed: number, shift: number, count: number) {
  // `^` yields a signed 32-bit result, and a negative remainder would index
  // outside the palette; `>>> 0` keeps it unsigned.
  return (((seed >>> shift) ^ (seed >>> (shift + 7))) >>> 0) % count;
}

const PALETTE = [
  ["#2f6df6", "#7aa2ff", "#d7e3ff"],
  ["#0e9f6e", "#5fd3a5", "#d1f5e6"],
  ["#d9480f", "#ff922b", "#ffe8cc"],
  ["#a21caf", "#e879f9", "#fae8ff"],
  ["#0f766e", "#2dd4bf", "#ccfbf1"],
  ["#b45309", "#fbbf24", "#fef3c7"],
  ["#be123c", "#fb7185", "#ffe4e6"],
  ["#4338ca", "#a5b4fc", "#e0e7ff"],
] as const;

// The Rearvy mark: a rounded triangle with a slanted hollow and a dot, split into a light and a shaded half.
const MARK_PATH =
  "M38 3C47 3 51 12 57 25L70 51C78 67 72 74 60 74L20 74C5 74 0 65 8 50L27 15C30 8 33 3 38 3Z";

/**
 * A worker's avatar: the Rearvy mark on a soft gradient tile. The tile colour comes from a seed so each worker keeps its
 * own look. Drawn as inline SVG (no image, no network, no dependency). While `working`, a light ring orbits the tile
 * and the mark's dot pulses, so a busy worker is visibly alive. Motion stops for people who ask for less of it.
 */
export function SlaveAvatar({
  name,
  seed,
  size = 36,
  className,
  working = false,
}: {
  name: string;
  seed: string;
  size?: number;
  className?: string;
  working?: boolean;
}) {
  const h = hash(seed);
  const [dark, mid, light] = PALETTE[pick(h, 0, PALETTE.length)];
  const rotate = 135 + pick(h, 3, 4) * 20;
  const id = `slave-${h.toString(36)}`;

  return (
    <span
      role="img"
      aria-label={name}
      className={cn("relative inline-flex shrink-0", working && "rv-working", className)}
      style={{ height: size, width: size, "--rv-accent": light } as React.CSSProperties}
    >
      {working ? <span aria-hidden className="rv-ring" /> : null}
      <span className="inline-flex size-full overflow-hidden rounded-[30%] shadow-sm ring-1 ring-white/10">
        <svg aria-hidden="true" viewBox="0 0 80 80" width={size} height={size}>
          <defs>
            <linearGradient id={`${id}-tile`} gradientTransform={`rotate(${rotate} .5 .5)`}>
              <stop offset="0" stopColor={mid} />
              <stop offset="1" stopColor={dark} />
            </linearGradient>
            <clipPath id={`${id}-mark`}>
              <path d={MARK_PATH} />
            </clipPath>
          </defs>
          <rect width="80" height="80" fill={`url(#${id}-tile)`} />
          <circle cx="62" cy="14" r="26" fill={light} opacity="0.16" />
          <g transform="translate(17 15) scale(0.58)">
            <g clipPath={`url(#${id}-mark)`}>
              <rect x="0" y="0" width="80" height="80" fill="#ffffff" opacity="0.5" />
              <path d="M0 0H39C37 20 36 48 41 80H0Z" fill="#ffffff" opacity="0.98" />
            </g>
            <ellipse cx="44" cy="37" rx="10.5" ry="17" transform="rotate(-18 44 37)" fill={dark} opacity="0.92" />
            <circle className="rv-dot" cx="20" cy="57" r="5.4" fill={dark} />
          </g>
        </svg>
      </span>
    </span>
  );
}

const DOT: Record<CoworkerState, string> = {
  working: "bg-emerald-500",
  needs_you: "bg-amber-500",
  scheduled: "bg-sky-500",
  stopped: "bg-muted-foreground/60",
  idle: "bg-muted-foreground/30",
};

/** The live state of a worker as a dot, with the label for assistive tech. */
export function StatusDot({
  state,
  label,
  className,
}: {
  state: CoworkerState;
  label: string;
  className?: string;
}) {
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn("relative inline-flex size-2.5 shrink-0", className)}
    >
      {state === "working" ? (
        <span
          aria-hidden
          className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500/60 motion-reduce:hidden"
        />
      ) : null}
      <span className={cn("relative inline-flex size-2.5 rounded-full", DOT[state])} />
    </span>
  );
}
