"use client";

import { useEffect, useRef, useState } from "react";
import { Calculator, Lightbulb, MessageCircleQuestion, ShieldAlert, X } from "lucide-react";

import { getMeetingBridge } from "@/lib/meetings/meeting-bridge";

type Card = { id: string; kind: string; title: string; body: string };

const MAX_VISIBLE = 6;
/** A card fades out by itself so the screen is never cluttered during a call. */
const CARD_LIFETIME_MS = 45_000;

const KIND_STYLE: Record<string, { label: string; icon: typeof Lightbulb; accent: string }> = {
  pricing: { label: "Pricing", icon: Calculator, accent: "text-emerald-300" },
  fact_check: { label: "Fact check", icon: ShieldAlert, accent: "text-amber-300" },
  answer: { label: "Answer", icon: MessageCircleQuestion, accent: "text-sky-300" },
  suggestion: { label: "Suggestion", icon: Lightbulb, accent: "text-violet-300" },
};

/**
 * The silent copilot's private window. The desktop app excludes this window from
 * screen sharing and recording, so only the owner sees it. It is text only: it
 * never speaks, and it never types into the call.
 */
export function MeetingCopilot() {
  const [cards, setCards] = useState<Card[]>([]);
  const root = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    document.documentElement.dataset.rearvyNotetakerOverlay = "true";
    document.body.dataset.rearvyNotetakerOverlay = "true";
    return () => {
      delete document.documentElement.dataset.rearvyNotetakerOverlay;
      delete document.body.dataset.rearvyNotetakerOverlay;
    };
  }, []);

  useEffect(() => {
    const off = getMeetingBridge()?.onCopilotCards?.((incoming) => {
      setCards((current) => [...incoming, ...current].slice(0, MAX_VISIBLE));
    });
    return () => off?.();
  }, []);

  useEffect(() => {
    if (cards.length === 0) return;
    const timer = setTimeout(() => setCards((current) => current.slice(0, -1)), CARD_LIFETIME_MS);
    return () => clearTimeout(timer);
  }, [cards]);

  // The window is sized to its cards; with none, it collapses to a small, quiet dot.
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const report = () => void getMeetingBridge()?.copilotResize?.(element.offsetHeight + 8);
    report();
    const observer = new ResizeObserver(report);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="flex h-screen w-screen flex-col justify-end p-1">
      <div ref={root} className="flex flex-col gap-2">
        {cards.length === 0 ? (
          <div
            title="Rearvy copilot is listening. Ctrl+Alt+H hides this window."
            className="ml-auto size-2.5 rounded-full bg-emerald-400/70"
            aria-label="Copilot is listening"
          />
        ) : (
          cards.map((card) => {
            const style = KIND_STYLE[card.kind] ?? KIND_STYLE.suggestion;
            const Icon = style.icon;
            return (
              <div
                key={card.id}
                role="status"
                className="rounded-2xl bg-[#101614]/95 px-3.5 py-3 text-white shadow-2xl ring-1 ring-white/10"
              >
                <div className="flex items-center gap-2">
                  <Icon className={`size-3.5 ${style.accent}`} aria-hidden />
                  <span className={`text-[10px] font-semibold uppercase tracking-wide ${style.accent}`}>{style.label}</span>
                  <button
                    type="button"
                    aria-label="Dismiss"
                    onClick={() => setCards((current) => current.filter((item) => item.id !== card.id))}
                    className="ml-auto rounded p-0.5 text-white/40 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                  >
                    <X className="size-3.5" aria-hidden />
                  </button>
                </div>
                <p className="mt-1 text-sm font-medium leading-snug">{card.title}</p>
                <p className="mt-0.5 text-[13px] leading-snug text-white/75">{card.body}</p>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
