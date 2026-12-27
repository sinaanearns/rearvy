"use client";

import Image from "next/image";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  Activity,
  ArrowUp,
  BarChart3,
  Bell,
  ChevronDown,
  Clapperboard,
  Folder,
  LineChart,
  Mic,
  Package,
  Palette,
  PanelLeft,
  PanelRight,
  Plus,
  Search,
  ShieldCheck,
  ShoppingCart,
  Users,
} from "lucide-react";

// Mirrors the signed-in workspace: sidebar navigation from
// `components/layout/sidebar.tsx` and the empty chat state from
// `components/chat/chat-templates.tsx`.
const sidebarNavigation = [
  { label: "Work", icon: Activity },
  { label: "Insights", icon: LineChart },
  { label: "Library", icon: Clapperboard },
  { label: "Apps", icon: Package },
];

const sidebarChats = [
  "Monday revenue review",
  "Competitor pricing scan",
  "Supplier invoice follow-ups",
  "Q4 launch plan",
  "Find clients in Austin",
];

const chatTemplates = [
  {
    icon: Search,
    label: "Research competitors",
    prompt: "Open the browser and research my top competitors. Capture useful pages, cite sources, and summarize what to copy or avoid.",
  },
  { icon: Users, label: "Find clients", prompt: "Act as my client-finding assistant and qualify every lead." },
  { icon: Palette, label: "Design product", prompt: "Design a premium product concept for my brand." },
  { icon: ShoppingCart, label: "Check orders", prompt: "Show my recent orders and flag anything that needs action." },
  { icon: BarChart3, label: "Check numbers", prompt: "How much did we do this month? Break it down by channel." },
];

const composerPrompts = [
  "Prep Monday's revenue review from Shopify and Stripe",
  "Research our top three competitors and cite every source",
  "Draft follow-ups to quiet leads. Don't send until I approve",
  "Every weekday at 8am, brief me on orders and refunds",
] as const;

const typewriterTiming = {
  typeMs: 38,
  deleteMs: 14,
  holdMs: 2600,
  pauseMs: 380,
};

type TypewriterState = {
  promptIndex: number;
  length: number;
  phase: "typing" | "holding" | "deleting";
};

function subscribeToReducedMotion(onChange: () => void) {
  const query = window.matchMedia("(prefers-reduced-motion: reduce)");
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function usePrefersReducedMotion() {
  return useSyncExternalStore(
    subscribeToReducedMotion,
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => true
  );
}

function useTypewriter(prompts: readonly string[], active: boolean) {
  // Starts fully typed so the static HTML and reduced-motion view read well.
  const [state, setState] = useState<TypewriterState>({
    promptIndex: 0,
    length: prompts[0].length,
    phase: "holding",
  });

  useEffect(() => {
    if (!active) {
      return;
    }

    const prompt = prompts[state.promptIndex];
    let delay: number;
    let next: TypewriterState;

    if (state.phase === "holding") {
      delay = typewriterTiming.holdMs;
      next = { ...state, phase: "deleting" };
    } else if (state.phase === "deleting") {
      if (state.length === 0) {
        delay = typewriterTiming.pauseMs;
        next = { promptIndex: (state.promptIndex + 1) % prompts.length, length: 0, phase: "typing" };
      } else {
        delay = typewriterTiming.deleteMs;
        next = { ...state, length: state.length - 1 };
      }
    } else if (state.length >= prompt.length) {
      delay = 0;
      next = { ...state, phase: "holding" };
    } else {
      // Small deterministic variation keeps the cadence from feeling robotic.
      delay = typewriterTiming.typeMs + (state.length % 4) * 11;
      next = { ...state, length: state.length + 1 };
    }

    const timer = window.setTimeout(() => setState(next), delay);
    return () => window.clearTimeout(timer);
  }, [active, prompts, state]);

  return prompts[state.promptIndex].slice(0, state.length);
}

function useIsOnScreen<T extends Element>() {
  const ref = useRef<T | null>(null);
  const [isOnScreen, setIsOnScreen] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === "undefined") {
      return;
    }

    const observer = new IntersectionObserver(([entry]) => setIsOnScreen(entry.isIntersecting), {
      threshold: 0.2,
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return [ref, isOnScreen] as const;
}

export function RearvyDesktopPreview() {
  const prefersReducedMotion = usePrefersReducedMotion();
  const [previewRef, isOnScreen] = useIsOnScreen<HTMLDivElement>();
  const typedPrompt = useTypewriter(composerPrompts, isOnScreen && !prefersReducedMotion);
  const hasPrompt = typedPrompt.length > 0;

  return (
    <div
      ref={previewRef}
      className="rearvy-sky-window"
      role="img"
      aria-label="The Rearvy desktop app: a sidebar with Work, Insights, Library, Apps, and recent chats, next to a new chat that suggests workflows and a message composer."
    >
      <div className="grid h-full grid-cols-1 md:grid-cols-[228px_minmax(0,1fr)] xl:grid-cols-[252px_minmax(0,1fr)]" aria-hidden>
        <aside className="hidden min-h-0 flex-col border-r border-white/[0.08] bg-[#09090a] md:flex">
          <div className="flex h-14 shrink-0 items-center gap-3 border-b border-white/[0.08] px-4">
            <div className="flex items-center gap-[7px]">
              <span className="h-[11px] w-[11px] rounded-full bg-[#ff5f57]" />
              <span className="h-[11px] w-[11px] rounded-full bg-[#febc2e]" />
              <span className="h-[11px] w-[11px] rounded-full bg-[#28c840]" />
            </div>
            <div className="ml-2 flex items-center gap-2">
              <Image src="/rearvy-logo.png" alt="" width={22} height={22} />
              <span className="text-[15px] font-semibold text-white">Rearvy</span>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-hidden px-2.5 pt-4 text-[13px]">
            <p className="px-2 pb-1.5 text-[11px] font-medium text-white/40">Menu</p>
            {sidebarNavigation.map((item) => (
              <div key={item.label} className="flex items-center gap-2.5 rounded-[7px] px-2 py-[7px] text-white/78">
                <item.icon className="h-4 w-4 text-white/60" />
                {item.label}
              </div>
            ))}

            <p className="px-2 pb-1.5 pt-5 text-[11px] font-medium text-white/40">Projects</p>
            <div className="flex items-center gap-2.5 rounded-[7px] px-2 py-[7px] text-white/78">
              <Folder className="h-4 w-4 text-white/60" />
              Store operations
            </div>

            <p className="px-2 pb-1.5 pt-5 text-[11px] font-medium text-white/40">Your chats</p>
            {sidebarChats.map((chat, index) => (
              <div
                key={chat}
                className={
                  index === 0
                    ? "truncate rounded-[7px] bg-white/[0.08] px-2 py-[7px] text-white"
                    : "truncate rounded-[7px] px-2 py-[7px] text-white/70"
                }
              >
                {chat}
              </div>
            ))}
          </div>

          <div className="flex shrink-0 items-center gap-2.5 border-t border-white/[0.08] px-4 py-3">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-[11px] font-semibold text-white/85">
              YW
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[13px] font-medium text-white/90">Your workspace</span>
              <span className="block text-[11px] text-white/45">Rearvy Enterprise</span>
            </span>
          </div>
        </aside>

        <div className="flex min-h-0 min-w-0 flex-col bg-[#040405]">
          <header className="flex h-14 shrink-0 items-center justify-between border-b border-white/[0.08] px-4">
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-[7px] md:hidden">
                <span className="h-[10px] w-[10px] rounded-full bg-[#ff5f57]" />
                <span className="h-[10px] w-[10px] rounded-full bg-[#febc2e]" />
                <span className="h-[10px] w-[10px] rounded-full bg-[#28c840]" />
              </div>
              <PanelLeft className="hidden h-[18px] w-[18px] text-white/55 md:block" />
              <span className="inline-flex items-center gap-1.5 rounded-[7px] border border-white/[0.14] px-2.5 py-1 text-[12px] font-medium text-white/85">
                <Plus className="h-3.5 w-3.5" />
                New Chat
              </span>
            </div>
            <div className="flex items-center gap-4 text-white/55">
              <span className="relative">
                <Bell className="h-[18px] w-[18px]" />
                <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-[#ff5f57]" />
              </span>
              <PanelRight className="hidden h-[18px] w-[18px] sm:block" />
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-[10px] font-semibold text-white/85">
                YW
              </span>
            </div>
          </header>

          <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden px-5 pt-6 sm:px-8">
            <p className="text-center text-[26px] font-semibold tracking-[-0.01em] text-white sm:text-[32px]">
              What should I do?
            </p>
            <p className="mt-2 max-w-md text-center text-[13px] leading-5 text-white/55">
              Start from a real agency workflow, then Rearvy can research, design, inspect, or operate from chat.
            </p>

            <div className="mt-7 grid w-full max-w-[640px] grid-cols-1 gap-2 sm:grid-cols-2">
              {chatTemplates.map((template, index) => (
                <div
                  key={template.label}
                  className={[
                    "flex min-w-0 items-center gap-3 rounded-[8px] border border-white/[0.09] bg-white/[0.035] px-3 py-2.5",
                    index === 0 ? "sm:col-span-2" : "",
                    index > 2 ? "hidden lg:flex" : "",
                  ].join(" ")}
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px] border border-white/10 bg-black text-white/60">
                    <template.icon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 text-left">
                    <span className="block truncate text-[13px] font-semibold text-white/92">{template.label}</span>
                    <span className="mt-0.5 block truncate text-[11px] text-white/45">{template.prompt}</span>
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="shrink-0 px-4 pb-4 pt-5 sm:px-8 sm:pb-5">
            <div className="mx-auto flex max-w-[700px] items-center gap-1.5 rounded-[16px] border border-white/[0.1] bg-[#0e0e10] p-1.5 shadow-[0_18px_40px_rgba(0,0,0,0.4)] sm:gap-2 sm:p-2">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white/60">
                <Plus className="h-4 w-4" />
              </span>
              <span className="hidden shrink-0 items-center gap-1.5 rounded-full px-2 py-1 text-[12px] text-white/65 sm:inline-flex">
                <ShieldCheck className="h-3.5 w-3.5" />
                Default permission
                <ChevronDown className="h-3 w-3" />
              </span>
              <span className="hidden h-8 w-8 shrink-0 items-center justify-center text-white/55 sm:flex">
                <Mic className="h-4 w-4" />
              </span>
              <span className="flex min-h-9 min-w-0 flex-1 items-center rounded-[10px] bg-white/[0.05] px-3 text-[13px] text-white/90 sm:text-[14px]">
                <span className="truncate">{typedPrompt}</span>
                <span className="rearvy-sky-caret" />
              </span>
              <span
                className={
                  hasPrompt
                    ? "flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-black transition-colors"
                    : "flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/15 text-white/50 transition-colors"
                }
              >
                <ArrowUp className="h-4 w-4" />
              </span>
            </div>
            <p className="mx-auto mt-2 flex max-w-[700px] items-center gap-1.5 px-1 text-[12px] text-white/45">
              <Folder className="h-3.5 w-3.5" />
              Work in a Folder
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
