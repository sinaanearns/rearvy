import type { ReactNode } from "react";

export type SkyTone = "dawn" | "noon" | "dusk";

/**
 * A rounded sky panel that frames a static product vignette. The vignette is
 * presentational, so the stage exposes a single description to assistive
 * technology instead.
 */
export function SkyStage({
  interactive = false,
  tone,
  label,
  className,
  children,
}: {
  interactive?: boolean;
  tone: SkyTone;
  /** Describes the vignette; interactive stages expose their controls separately. */
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      role={interactive ? "group" : "img"}
      aria-label={label}
      data-tone={tone}
      className={["rearvy-sky rearvy-sky-stage", className].filter(Boolean).join(" ")}
    >
      {children}
    </div>
  );
}
