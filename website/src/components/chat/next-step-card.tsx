"use client";

import { Bell, Bot, FileText, Megaphone, Presentation, Radar, Search, Workflow, X, type LucideIcon } from "lucide-react";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { pickNextStep, type FinishedTool, type NextStepIcon } from "@/lib/chat/next-step-recommendations";

const VISUALS: Record<NextStepIcon, { icon: LucideIcon; tile: string }> = {
  presentation: { icon: Presentation, tile: "from-violet-500/35 via-fuchsia-400/20 to-cyan-300/30" },
  document: { icon: FileText, tile: "from-sky-500/35 via-cyan-400/20 to-emerald-300/25" },
  automation: { icon: Workflow, tile: "from-emerald-500/35 via-teal-400/20 to-lime-300/25" },
  monitor: { icon: Radar, tile: "from-amber-500/35 via-orange-400/20 to-rose-300/25" },
  reminder: { icon: Bell, tile: "from-rose-500/35 via-pink-400/20 to-amber-300/25" },
  social: { icon: Megaphone, tile: "from-pink-500/35 via-purple-400/20 to-indigo-300/25" },
  search: { icon: Search, tile: "from-blue-500/35 via-indigo-400/20 to-violet-300/25" },
  worker: { icon: Bot, tile: "from-indigo-500/35 via-violet-400/20 to-sky-300/25" },
};

/** A message the chat sends as the user; the same event the schedule chips use. */
function sendAsUser(text: string) {
  window.dispatchEvent(new CustomEvent("rearvy:send-chat-prompt", { detail: { text } }));
}

/**
 * Under a finished reply: one idea for what to do next with what was just made, in the spirit of "Let your
 * slides do the talking". Pressing the button sends the prompt; the card then goes away.
 */
export function NextStepCard({ finished, seed }: { finished: FinishedTool[]; seed: string }) {
  const step = useMemo(() => pickNextStep(finished, seed), [finished, seed]);
  const [gone, setGone] = useState(false);
  if (!step || gone) return null;
  const { icon: Icon, tile } = VISUALS[step.icon];

  return (
    <section
      aria-label="Suggested next step"
      className="relative w-full max-w-[34rem] animate-in fade-in slide-in-from-bottom-1 rounded-[12px] border border-border/70 bg-card/70 p-4 duration-300 dark:border-white/10 dark:bg-white/[0.035]"
    >
      <button
        type="button"
        aria-label="Dismiss suggestion"
        onClick={() => setGone(true)}
        className="absolute right-2 top-2 rounded-md p-1 text-muted-foreground/70 transition hover:bg-accent hover:text-foreground"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
      <div className="flex items-start gap-4 pr-5">
        <div className="min-w-0 flex-1">
          <h3 className="text-[15px] font-semibold leading-6 text-foreground">{step.title}</h3>
          <p className="mt-1 text-sm leading-5 text-muted-foreground">{step.description}</p>
        </div>
        <div
          aria-hidden="true"
          className={cn("relative hidden h-[84px] w-[132px] shrink-0 items-center justify-center overflow-hidden rounded-[10px] border border-border/60 bg-gradient-to-br sm:flex dark:border-white/10", tile)}
        >
          <span className="absolute inset-0 opacity-30 [background-image:linear-gradient(to_right,currentColor_1px,transparent_1px),linear-gradient(to_bottom,currentColor_1px,transparent_1px)] [background-size:16px_16px] text-foreground/20" />
          <span className="relative flex h-10 w-10 items-center justify-center rounded-full bg-background/80 text-foreground shadow-sm backdrop-blur">
            <Icon className="h-5 w-5" />
          </span>
        </div>
      </div>
      <Button
        type="button"
        className="mt-4 w-full"
        onClick={() => {
          setGone(true);
          sendAsUser(step.prompt);
        }}
      >
        {step.cta}
      </Button>
    </section>
  );
}
