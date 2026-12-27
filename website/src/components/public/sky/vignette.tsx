import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";

/*
 * Building blocks for the static product vignettes on the sky-theme pages.
 * They render on the server and ship no client JavaScript.
 */

/** A frosted chat card floating near the top of a `SkyStage`. */
export const skyGlassCardClass =
  "rearvy-sky-glass absolute inset-x-[6%] top-[8%] rounded-[26px] p-5 sm:inset-x-[11%] sm:p-7";

export function SkillChip({ children }: { children: ReactNode }) {
  return (
    <span className="whitespace-nowrap rounded-[6px] bg-white/[0.12] px-1.5 py-0.5 font-mono text-[0.86em] text-white">
      {children}
    </span>
  );
}

export function UserBubble({ children }: { children: ReactNode }) {
  return (
    <p className="ml-auto w-fit max-w-[86%] rounded-[16px] bg-white/[0.13] px-4 py-3 text-[14px] leading-6 text-white/92 sm:text-[15px]">
      {children}
    </p>
  );
}

export function WorkedFor({ seconds, className }: { seconds: number; className?: string }) {
  return (
    <p className={["mt-5 flex items-center gap-1 text-[14px] text-white/50", className].filter(Boolean).join(" ")}>
      Worked for {seconds}s
      <ChevronRight className="h-3.5 w-3.5" />
    </p>
  );
}
