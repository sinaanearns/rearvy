"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, Video, AudioLines } from "lucide-react";

import { getMeetingBridge } from "@/lib/meetings/meeting-bridge";

/**
 * The small "Meeting detected" card the desktop app shows when a call starts.
 * It lives in its own transparent window and only asks the desktop app to start
 * the notetaker, snooze, or open settings.
 */
export function MeetingPrompt() {
  const [app, setApp] = useState("Meeting");
  const [menuOpen, setMenuOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    document.documentElement.dataset.rearvyNotetakerOverlay = "true";
    document.body.dataset.rearvyNotetakerOverlay = "true";
    const name = new URLSearchParams(window.location.search).get("app");
    if (name) setApp(name.slice(0, 80));
    return () => {
      delete document.documentElement.dataset.rearvyNotetakerOverlay;
      delete document.body.dataset.rearvyNotetakerOverlay;
    };
  }, []);

  useEffect(() => {
    void getMeetingBridge()?.resizePrompt?.(menuOpen);
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: MouseEvent) => {
      if (!menu.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menuOpen]);

  async function act(action: "start" | "snooze" | "settings" | "dismiss") {
    setBusy(true);
    try {
      await getMeetingBridge()?.promptAction?.(action);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex h-screen w-screen items-start justify-end p-1.5">
      <div
        role="alertdialog"
        aria-label="Meeting detected"
        className="relative flex w-full items-center gap-3 rounded-2xl bg-[#202020] px-4 py-3 text-white shadow-2xl ring-1 ring-white/10"
      >
        <Video className="size-5 shrink-0 text-amber-400" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">Meeting detected</p>
          <p className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-white/60">
            <span className="size-1.5 shrink-0 rounded-full bg-emerald-400" aria-hidden />
            <span className="truncate">{app} · ask everyone for consent</span>
          </p>
        </div>
        <div ref={menu} className="relative flex shrink-0 overflow-hidden rounded-xl bg-[#fffbe8] text-[#1a1a1a]">
          <button
            type="button"
            disabled={busy}
            onClick={() => void act("start")}
            className="flex items-center gap-2 px-3 py-2 text-sm font-medium hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-60"
          >
            <span className="flex size-6 items-center justify-center rounded-md bg-[#1a1a1a] text-white">
              <AudioLines className="size-3.5" aria-hidden />
            </span>
            Start Notetaker
          </button>
          <button
            type="button"
            aria-label="More options"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
            className="border-l border-black/10 px-2 hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            <ChevronDown className="size-4" aria-hidden />
          </button>
          {menuOpen ? (
            <div className="absolute right-0 top-full z-10 mt-1 w-52 overflow-hidden rounded-xl bg-[#202020] py-1 text-sm text-white shadow-xl ring-1 ring-white/10">
              <button
                type="button"
                className="block w-full px-4 py-2.5 text-left hover:bg-white/10"
                onClick={() => void act("snooze")}
              >
                Snooze for 2 min
              </button>
              <button
                type="button"
                className="block w-full px-4 py-2.5 text-left hover:bg-white/10"
                onClick={() => void act("settings")}
              >
                Notification settings
              </button>
              <button
                type="button"
                className="block w-full px-4 py-2.5 text-left hover:bg-white/10"
                onClick={() => void act("dismiss")}
              >
                Not now
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
