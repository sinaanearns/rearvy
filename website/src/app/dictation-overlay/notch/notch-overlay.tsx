"use client";

import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Check, X } from "lucide-react";
import type { NotchCard, NotchEmailItem, NotchFileItem } from "@/lib/voice/notch/notch-cards";
import { isNotchPanelVisible, type NotchState, type NotchToast } from "@/lib/voice/notch/notch-state";
import {
  ApprovalCardView,
  CalendarEventCardView,
  EmailComposeCardView,
  EmailListCardView,
  FileListCardView,
  NoticeCardView,
  ReminderSetCardView,
} from "./notch-card-views";
import { CalendarMark, GmailMark } from "./notch-icons";
import styles from "./notch.module.css";

/** Handlers for the existing result and approval cards. The island's own actions are in `IslandHandlers`. */
export type NotchHandlers = {
  onToggleMaria: () => void;
  onSendEmail: (card: Extract<NotchCard, { kind: "email-compose" }>) => void;
  onSaveDraft: (card: Extract<NotchCard, { kind: "email-compose" }>) => void;
  onConfirm: (card: Extract<NotchCard, { kind: "calendar-event" | "approval" }>) => void;
  onDecline: (card: Extract<NotchCard, { kind: "calendar-event" | "approval" }>) => void;
  onDiscardCard: (cardId: string) => void;
  onOpenFile: (item: NotchFileItem) => void;
  onOpenEmail: (item: NotchEmailItem) => void;
  onOpenLink: (url: string) => void;
};

const EASE = "cubic-bezier(0.32,0.72,0,1)";

/** Animates its height as its content changes, which CSS cannot do for `auto`. */
export function AutoHeight({ children, className, style }: { children: ReactNode; className?: string; style?: CSSProperties }) {
  const inner = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | null>(null);

  useLayoutEffect(() => {
    const element = inner.current;
    if (!element) return;
    setHeight(element.offsetHeight);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setHeight(element.offsetHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      className={className}
      style={{ ...style, height: height ?? undefined, transition: `height 450ms ${EASE}, width 450ms ${EASE}, box-shadow 300ms ease` }}
    >
      <div ref={inner}>{children}</div>
    </div>
  );
}

export function CardView({ card, state, handlers }: { card: NotchCard; state: NotchState; handlers: NotchHandlers }) {
  const busy = state.busyCardId === card.id;
  const error = state.cardError?.cardId === card.id ? state.cardError.message : null;
  switch (card.kind) {
    case "email-compose":
      return (
        <EmailComposeCardView
          card={card}
          busy={busy}
          error={error}
          onSend={() => handlers.onSendEmail(card)}
          onSaveDraft={() => handlers.onSaveDraft(card)}
          onDiscard={() => handlers.onDiscardCard(card.id)}
        />
      );
    case "calendar-event":
      return (
        <CalendarEventCardView
          card={card}
          busy={busy}
          error={error}
          onConfirm={() => handlers.onConfirm(card)}
          onDecline={() => handlers.onDecline(card)}
          onOpen={handlers.onOpenLink}
        />
      );
    case "approval":
      return (
        <ApprovalCardView
          card={card}
          busy={busy}
          error={error}
          onConfirm={() => handlers.onConfirm(card)}
          onDecline={() => handlers.onDecline(card)}
        />
      );
    case "file-list":
      return <FileListCardView card={card} onOpenItem={handlers.onOpenFile} onClose={() => handlers.onDiscardCard(card.id)} />;
    case "email-list":
      return <EmailListCardView card={card} onOpenItem={handlers.onOpenEmail} onClose={() => handlers.onDiscardCard(card.id)} />;
    case "notice":
      return <NoticeCardView card={card} onOpenLink={handlers.onOpenLink} onClose={() => handlers.onDiscardCard(card.id)} />;
    case "reminder-set":
      return <ReminderSetCardView card={card} />;
  }
}

export function KeyCap({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded-[5px] bg-white/10 px-1.5 py-px font-sans text-[9.5px] font-medium text-white/60">{children}</kbd>
  );
}

const TOAST_ICON: Record<NotchToast["kind"], ReactNode> = {
  "email-sent": <span className={styles.gmailTile}><GmailMark className="h-6 w-6" /></span>,
  "draft-saved": <span className={styles.gmailTile}><GmailMark className="h-6 w-6" /></span>,
  "event-created": <CalendarMark className="h-6 w-6" />,
  done: <Check className="h-4 w-4 text-white" strokeWidth={3} aria-hidden="true" />,
  error: <X className="h-4 w-4 text-white" strokeWidth={3} aria-hidden="true" />,
};

/** "Email sent ✓": a glowing pill that appears under the notch and fades away. */
export function SentToast({ toast }: { toast: NotchToast }) {
  const failed = toast.kind === "error";
  return (
    <div
      role="status"
      aria-live="polite"
      data-notch-region
      className={`${styles.toast} ${failed ? styles.toastError : ""}`}
    >
      {TOAST_ICON[toast.kind]}
      <span className={styles.toastLabel}>{toast.label}</span>
      {!failed && toast.kind !== "done" && <Check className={`${styles.toastIcon} h-5 w-5`} strokeWidth={3} aria-hidden="true" />}
    </div>
  );
}

/**
 * Everything the notch draws below the panel (toast, reminders). The dock
 * renders the panel itself, so the collapsed handle and the panel share a slot.
 */
export function NotchAccessories({ state }: { state: NotchState }) {
  if (!state.toast) return null;
  const compactConfirmation = state.cards.length === 0 && !state.utterance && !state.answer;
  return (
    <div className={`${styles.accessories} ${compactConfirmation ? styles.confirmation : ""}`}>
      <SentToast toast={state.toast} />
    </div>
  );
}

export { isNotchPanelVisible };
