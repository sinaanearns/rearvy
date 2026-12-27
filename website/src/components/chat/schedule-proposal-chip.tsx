"use client";

import { useMemo, useState } from "react";
import { Clock, ArrowRight, Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface ScheduleProposalConfig {
  title: string;
  target?: string;
  frequency?: string;
  condition?: string;
  prompt?: string;
  category?: string;
}

export function normalizeScheduleProposalConfig(configText: string): ScheduleProposalConfig {
  const trimmed = configText.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object") {
        return {
          title: String(parsed.title || "Watch Target"),
          target: parsed.target ? String(parsed.target) : undefined,
          frequency: parsed.frequency ? String(parsed.frequency) : "daily",
          condition: parsed.condition ? String(parsed.condition) : undefined,
          prompt: parsed.prompt ? String(parsed.prompt) : undefined,
          category: parsed.category ? String(parsed.category) : undefined,
        };
      }
    } catch {
      // Fallback to plain text
    }
  }

  // Treat raw text as title
  return {
    title: trimmed || "Watch Target",
    frequency: "daily",
  };
}

export function ScheduleProposalChip({ configText }: { configText: string }) {
  const config = useMemo(() => normalizeScheduleProposalConfig(configText), [configText]);
  const [isTriggered, setIsTriggered] = useState(false);

  const handleClick = () => {
    if (isTriggered) return;
    setIsTriggered(true);

    const promptText =
      config.prompt ||
      `Schedule a ${config.frequency || "daily"} monitor: "${config.title}"${
        config.target ? ` for ${config.target}` : ""
      }${config.condition ? ` alerting if "${config.condition}"` : ""}.`;

    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("rearvy:send-chat-prompt", {
          detail: { text: promptText },
        })
      );
    }

    setTimeout(() => {
      setIsTriggered(false);
    }, 2500);
  };

  return (
    <div className="my-2 inline-block">
      <Button
        onClick={handleClick}
        disabled={isTriggered}
        variant="outline"
        className={cn(
          "group relative inline-flex items-center gap-2 rounded-full border border-border/80 bg-secondary/40 px-3.5 py-1.5 text-xs font-medium text-foreground shadow-sm backdrop-blur-md transition-all hover:border-primary/50 hover:bg-secondary/70 hover:shadow-md active:scale-[0.98]",
          isTriggered && "border-emerald-500/50 bg-emerald-500/10 text-emerald-400"
        )}
      >
        {isTriggered ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
        ) : (
          <Clock className="h-3.5 w-3.5 text-sky-400 transition-transform group-hover:scale-110" />
        )}
        <span className="font-semibold">{config.title}</span>
        {!isTriggered && (
          <ArrowRight className="h-3 w-3 text-muted-foreground opacity-60 transition-all group-hover:translate-x-0.5 group-hover:opacity-100" />
        )}
      </Button>
    </div>
  );
}
