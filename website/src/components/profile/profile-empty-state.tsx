import Link from "next/link";
import { ArrowRight, type LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";

type ProfileEmptyStateTone = "neutral" | "amber" | "emerald";

const profileEmptyStateShell =
  "border-border/70 bg-muted/30 dark:border-white/10 dark:bg-white/[0.04]";

const profileEmptyStateTones: Record<
  ProfileEmptyStateTone,
  { icon: string; accent: string; action: string }
> = {
  neutral: {
    icon: "border-border/70 bg-muted/40 text-muted-foreground dark:border-white/12 dark:bg-white/[0.05] dark:text-white/75",
    accent: "bg-foreground/30 dark:bg-white/30",
    action:
      "border-border/70 bg-background/[0.82] text-foreground hover:border-foreground/25 hover:bg-muted dark:border-white/10 dark:bg-white/[0.05] dark:hover:border-white/18 dark:hover:bg-white/[0.09]",
  },
  amber: {
    icon: "border-amber-200/40 bg-amber-200/10 text-amber-600 dark:border-amber-200/20 dark:text-amber-100",
    accent: "bg-amber-400/60 dark:bg-amber-200/45",
    action:
      "border-border/70 bg-background/[0.76] text-foreground hover:border-amber-200/50 hover:bg-muted dark:border-white/10 dark:bg-white/[0.06] dark:hover:border-amber-200/28 dark:hover:bg-white/[0.1]",
  },
  emerald: {
    icon: "border-emerald-200/40 bg-emerald-200/10 text-emerald-600 dark:border-emerald-200/20 dark:text-emerald-100",
    accent: "bg-emerald-400/60 dark:bg-emerald-200/45",
    action:
      "border-border/70 bg-background/[0.76] text-foreground hover:border-emerald-200/50 hover:bg-muted dark:border-white/10 dark:bg-white/[0.06] dark:hover:border-emerald-200/28 dark:hover:bg-white/[0.1]",
  },
};

export function ProfileEmptyState({
  icon: Icon,
  title,
  detail,
  action,
  tone = "neutral",
  className,
}: {
  icon: LucideIcon;
  title: string;
  detail: string;
  action?: {
    href: string;
    label: string;
  };
  tone?: ProfileEmptyStateTone;
  className?: string;
}) {
  const toneStyles = profileEmptyStateTones[tone];

  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-[8px] border p-4 shadow-sm shadow-black/[0.03]",
        profileEmptyStateShell,
        className
      )}
    >
      <span aria-hidden className={cn("absolute inset-y-0 left-0 w-1", toneStyles.accent)} />
      <div className="flex min-w-0 items-start gap-3 pl-1">
        <span
          aria-hidden
          className={cn(
            "flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] border",
            toneStyles.icon
          )}
        >
          <Icon className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">{title}</p>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">{detail}</p>
          {action ? (
            <Link
              href={action.href}
              className={cn(
                "mt-3 inline-flex min-h-9 items-center justify-center gap-2 rounded-[8px] border px-3 text-xs font-semibold shadow-sm shadow-black/[0.02] transition-colors",
                toneStyles.action
              )}
            >
              {action.label}
              <ArrowRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          ) : null}
        </div>
      </div>
    </div>
  );
}
