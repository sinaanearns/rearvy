"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n/i18n-provider";
import {
  getActiveWorkspaceMode,
  workspaceModeOptions,
} from "./workspace-mode-options";

export function WorkspaceModeToggle({ className }: { className?: string }) {
  const { t } = useI18n();
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const activeMode = getActiveWorkspaceMode(pathname, searchParams.get("mode"));

  return (
    <div
      role="tablist"
      aria-label="Workspace mode"
      className={cn(
        "inline-flex items-center gap-1 rounded-[8px] border border-border/70 bg-muted/50 p-1 shadow-sm shadow-slate-950/[0.03]",
        className
      )}
    >
      {workspaceModeOptions.map((mode) => {
        const isActive = mode.id === activeMode;

        return (
          <button
            key={mode.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            // Staying put keeps an open chat from being reset to its index when
            // the already-active mode is clicked.
            onClick={() => {
              if (!isActive) {
                router.push(mode.href);
              }
            }}
            className={cn(
              "rounded-[8px] px-4 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              isActive
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            {t(mode.label)}
          </button>
        );
      })}
    </div>
  );
}
