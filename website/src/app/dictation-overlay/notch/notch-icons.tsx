"use client";

import { Bell, FileText, Folder } from "lucide-react";
import styles from "./notch.module.css";
import { GlobeOrb } from "./globe-orb";
import { playMariaWakeSound } from "@/lib/voice/wake-sound";
import { isMariaSilent } from "@/lib/voice/maria-speech";
import { triggerWake, useWake } from "./wake-store";

export { GlobeOrb } from "./globe-orb";

/** Small marks the notch cards use. Purely decorative, so they are hidden from assistive tech. */

export function GmailMark({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path fill="#4285F4" d="M2 6.6v10.9A1.5 1.5 0 0 0 3.5 19H6V9.9z" />
      <path fill="#34A853" d="M18 19h2.5a1.5 1.5 0 0 0 1.5-1.5V6.6l-4 3.3z" />
      <path fill="#FBBC04" d="M18 5.7v4.2l4-3.3V5.9c0-1.7-1.9-2.6-3.2-1.7z" />
      <path fill="#EA4335" d="M6 9.9V5.7l6 4.5 6-4.5v4.2l-6 4.5z" />
      <path fill="#C5221F" d="M2 5.9v.7l4 3.3V5.7L5.2 4.2C3.9 3.3 2 4.2 2 5.9z" />
    </svg>
  );
}

export function CalendarMark({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <rect x="3" y="3" width="18" height="18" rx="3.2" fill="#fff" />
      <path fill="#4285F4" d="M3 6.2A3.2 3.2 0 0 1 6.2 3H21v6H3z" />
      <path fill="#EA4335" d="M18 3h-1.5v6H21V6a3 3 0 0 0-3-3z" opacity=".95" />
      <path fill="#FBBC04" d="M21 17.8a3.2 3.2 0 0 1-3.2 3.2H17v-4h4z" />
      <path fill="#34A853" d="M3 17.8A3.2 3.2 0 0 0 6.2 21H7v-4H3z" />
      <text x="12" y="17" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#3c4043" fontFamily="Arial, sans-serif">31</text>
    </svg>
  );
}

export function FolderTile({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center justify-center rounded-[6px] bg-gradient-to-b from-[#4da3ff] to-[#1f6fe0] text-white ${className}`} aria-hidden="true">
      <Folder className="h-3 w-3" strokeWidth={2.4} />
    </span>
  );
}

export function BellTile({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center justify-center rounded-[6px] bg-gradient-to-b from-[#ffb04a] to-[#f2751a] text-white ${className}`} aria-hidden="true">
      <Bell className="h-3 w-3" strokeWidth={2.6} fill="currentColor" />
    </span>
  );
}

export function DocumentGlyph({ folder = false }: { folder?: boolean }) {
  if (folder) {
    return <Folder className="h-[15px] w-[15px] text-[#58a6ff]" strokeWidth={2} fill="rgba(88,166,255,.25)" aria-hidden="true" />;
  }
  return (
    <span className="inline-flex h-[17px] w-[14px] items-center justify-center rounded-[3px] bg-gradient-to-b from-white to-[#d9dde3] text-[#6b7280]" aria-hidden="true">
      <FileText className="h-2.5 w-2.5" strokeWidth={2.2} />
    </span>
  );
}

/** The same Maria control in the toolbar and in her listening/results panel. */
export function MariaOrbButton({
  active,
  disabled = false,
  state = "idle",
  onClick,
  onUrgentClick,
}: {
  active: boolean;
  disabled?: boolean;
  state?: "idle" | "listening" | "thinking" | "speaking";
  onClick: () => void;
  onUrgentClick?: () => void;
}) {
  // Starting Maria plays a short wake-up (pop and ripple) on whichever orb is showing, plus a sound.
  const wake = useWake();
  const label = active ? "Stop Maria" : onUrgentClick ? "Review urgent Maria alert" : "Start Maria";
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={!active && onUrgentClick ? undefined : active}
      title={active || onUrgentClick ? label : "Talk to Maria"}
      disabled={disabled && !active && !onUrgentClick}
      onClick={() => {
        if (!active) {
          if (onUrgentClick) {
            onUrgentClick();
            return;
          }
          triggerWake();
          // The silent meeting copilot is on: no sound either.
          if (!isMariaSilent()) playMariaWakeSound();
        }
        onClick();
      }}
      className={`relative inline-flex h-9 shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-white/60 disabled:cursor-wait disabled:opacity-70 ${onUrgentClick ? "min-w-9 bg-red-600 text-white hover:bg-red-500" : ""}`}
    >
      {onUrgentClick ? <Bell className="size-4" aria-hidden="true" /> : (
        <>
          {wake > 0 ? <span key={wake} className={styles.orbWake} aria-hidden="true" /> : null}
          <span key={`orb-${wake}`} className={wake > 0 ? styles.orbPop : undefined}>
            {state === "thinking" ? <ThinkingDots /> : <GlobeOrb state={state} />}
          </span>
        </>
      )}
    </button>
  );
}

/** The four rising dots in the reference's otherwise quiet working notch. */
export function ThinkingDots() {
  return (
    <span className={styles.thinkingDots} aria-hidden="true">
      {[0, 1, 2, 3].map((index) => (
        <span
          key={index}
          className={styles.thinkingDot}
          style={{ animationDelay: `${index * 160}ms`, marginBottom: index * 1.5 }}
        />
      ))}
    </span>
  );
}
