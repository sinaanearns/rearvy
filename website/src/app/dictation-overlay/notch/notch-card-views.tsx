"use client";

import type { ReactNode } from "react";
import { AlertTriangle, ArrowUpRight, Check, Clock, LoaderCircle, User, Video, X } from "lucide-react";
import {
  formatFileSize,
  type NotchApprovalCard,
  type NotchCalendarEventCard,
  type NotchEmailComposeCard,
  type NotchEmailItem,
  type NotchEmailListCard,
  type NotchFileItem,
  type NotchFileListCard,
  type NotchNoticeCard,
  type NotchReminderSetCard,
} from "@/lib/voice/notch/notch-cards";
import { formatEventWhen, formatModified, formatReminderTime, summarizeRecipients } from "@/lib/voice/notch/notch-format";
import { BellTile, CalendarMark, DocumentGlyph, FolderTile, GmailMark } from "./notch-icons";

const CARD = "overflow-hidden rounded-[18px] bg-[#202124] text-white";
const HEADER = "flex h-9 items-center gap-2 bg-[#3c3c3f] px-3 text-[13px] font-semibold";
const GLOW = "shadow-[0_0_0_1.5px_rgba(59,130,246,.65),0_0_14px_2px_rgba(37,99,235,.5)]";
const PRIMARY =
  "inline-flex h-[30px] items-center justify-center gap-1.5 rounded-full bg-[#2f6bed] px-4 text-[13px] font-semibold text-white transition hover:bg-[#4379f0] disabled:cursor-wait disabled:opacity-70";
const QUIET = "text-[12px] text-white/55 transition hover:text-white/90 disabled:opacity-50";

function Chip({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex max-w-full items-center truncate rounded-full bg-[#2f3b52] px-2.5 py-[3px] text-[11px] text-[#c4d6f8]">
      {children}
    </span>
  );
}

function CloseButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="ml-auto flex h-5 w-5 items-center justify-center rounded-full text-white/55 transition hover:bg-white/10 hover:text-white"
    >
      <X className="h-3 w-3" aria-hidden="true" />
    </button>
  );
}

function CardError({ message }: { message: string }) {
  return (
    <p role="alert" className="flex items-start gap-1.5 px-3 pb-2 text-[11.5px] leading-4 text-amber-200">
      <AlertTriangle className="mt-px h-3 w-3 shrink-0" aria-hidden="true" />
      {message}
    </p>
  );
}

// -- email draft ----------------------------------------------------------

export function EmailComposeCardView({
  card,
  busy,
  error,
  onSend,
  onSaveDraft,
  onDiscard,
}: {
  card: NotchEmailComposeCard;
  busy: boolean;
  error: string | null;
  onSend: () => void;
  onSaveDraft: () => void;
  onDiscard: () => void;
}) {
  const sendsNow = card.canSend;
  return (
    <article className={`${CARD} ${GLOW}`} aria-label="Email draft">
      <header className={HEADER}>
        <GmailMark />
        New Message
        <CloseButton label="Discard this draft" onClick={onDiscard} />
      </header>
      <div className="flex min-h-8 items-center gap-2 border-b border-white/10 px-3 py-1.5 text-[12px]">
        <span className="w-6 shrink-0 text-white/50">To</span>
        <div className="flex min-w-0 flex-wrap gap-1.5">
          {card.to.map((address) => (
            <Chip key={address}>{address}</Chip>
          ))}
          {card.cc.length > 0 && <span className="text-[11px] text-white/45">Cc {summarizeRecipients(card.cc)}</span>}
        </div>
      </div>
      <div className="truncate border-b border-white/10 px-3 py-2 text-[13px] font-medium">{card.subject}</div>
      <div className="max-h-[132px] overflow-y-auto whitespace-pre-wrap px-3 py-2.5 text-[13px] leading-[1.55] text-white/90">
        {card.body}
      </div>
      {card.warning && <p className="px-3 pb-1 text-[11px] leading-4 text-amber-200/90">{card.warning}</p>}
      {error && <CardError message={error} />}
      <footer className="flex items-center justify-between gap-3 px-3 pb-3 pt-1">
        <div className="flex flex-col items-start">
          {card.canDraft && sendsNow && (
            <button type="button" className={QUIET} disabled={busy} onClick={onSaveDraft}>
              Save as draft
            </button>
          )}
          <span className="text-[10.5px] text-white/35">
            {sendsNow ? "Nothing is sent until you press Send or say “send it”." : "This account can save drafts only."}
          </span>
        </div>
        <button type="button" className={PRIMARY} disabled={busy} onClick={sendsNow ? onSend : onSaveDraft}>
          {busy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
          {sendsNow ? "Send" : "Save draft"}
        </button>
      </footer>
    </article>
  );
}

// -- calendar event -------------------------------------------------------

export function CalendarEventCardView({
  card,
  busy,
  error,
  onConfirm,
  onDecline,
  onOpen,
}: {
  card: NotchCalendarEventCard;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onDecline: () => void;
  onOpen: (url: string) => void;
}) {
  const pending = card.status === "pending";
  const working = card.status === "working" || busy;
  return (
    <article className={`${CARD} ${pending ? GLOW : "ring-1 ring-white/10"}`} aria-label="Calendar event">
      <header className={HEADER}>
        <CalendarMark />
        {card.heading}
        {pending && <CloseButton label="Not now" onClick={onDecline} />}
      </header>
      <div className="px-4 pb-1 pt-3">
        <p className="border-b-2 border-[#3b82f6] pb-1.5 text-[15px] font-semibold leading-5">{card.title}</p>
      </div>
      <ul className="space-y-2.5 px-4 py-3 text-[12.5px]">
        <li className="flex items-center gap-3 font-semibold">
          <Clock className="h-3.5 w-3.5 shrink-0 text-white/55" aria-hidden="true" />
          {formatEventWhen(card.startIso, card.endIso)}
        </li>
        <li className="flex items-center gap-3">
          <User className="h-3.5 w-3.5 shrink-0 text-white/55" aria-hidden="true" />
          {card.attendees.length > 0 ? (
            <span className="flex min-w-0 flex-wrap gap-1.5">
              {card.attendees.map((address) => (
                <Chip key={address}>{address}</Chip>
              ))}
            </span>
          ) : (
            <span className="text-white/45">Just you</span>
          )}
        </li>
        <li className={`flex items-center gap-3 ${card.meet ? "text-white" : "text-white/40"}`}>
          <Video className="h-3.5 w-3.5 shrink-0 text-white/55" aria-hidden="true" />
          {card.meet ? "Google Meet" : card.location || "No video link"}
        </li>
      </ul>
      {error && <CardError message={error} />}
      {card.status === "failed" && <CardError message={card.message ?? "Calendar could not save this event."} />}
      <footer className="flex items-center justify-between gap-3 px-4 pb-3.5">
        {pending || working ? (
          <>
            <span className="text-[10.5px] text-white/35">
              {card.attendees.length > 0 ? "Guests get an invite when you create it." : "Say “create it” or press Create."}
            </span>
            <button type="button" className={PRIMARY} disabled={working} onClick={onConfirm}>
              {working ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
              {working ? "Creating" : "Create"}
            </button>
          </>
        ) : card.status === "created" ? (
          <>
            <span className="flex items-center gap-1.5 text-[12px] font-medium text-emerald-300">
              <Check className="h-3.5 w-3.5" aria-hidden="true" /> Added to Calendar
            </span>
            {card.htmlLink && (
              <button type="button" className={QUIET} onClick={() => onOpen(card.htmlLink!)}>
                Open <ArrowUpRight className="ml-0.5 inline h-3 w-3" aria-hidden="true" />
              </button>
            )}
          </>
        ) : card.status === "declined" ? (
          <span className="text-[12px] text-white/50">Not added</span>
        ) : null}
      </footer>
    </article>
  );
}

// -- file list ------------------------------------------------------------

export function FileListCardView({
  card,
  onOpenItem,
  onClose,
}: {
  card: NotchFileListCard;
  onOpenItem: (item: NotchFileItem) => void;
  onClose: () => void;
}) {
  const more = card.total - card.items.length;
  return (
    <article className={`${CARD} ring-1 ring-white/10`} aria-label={card.title}>
      <header className="flex items-center gap-2 px-3 pb-1.5 pt-2.5 text-[13px] font-semibold">
        <FolderTile />
        <span className="min-w-0 truncate">
          {card.title} — {card.total} {card.total === 1 ? "item" : "items"}
        </span>
        <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-white/45" aria-hidden="true" />
        <CloseButton label="Close the list" onClick={onClose} />
      </header>
      <div className="grid grid-cols-[1fr_auto_auto] gap-x-4 border-b border-white/10 px-3 pb-1 pl-[34px] text-[10.5px] text-white/40">
        <span>Name</span>
        <span className="w-14 text-right">Size</span>
        <span className="w-[72px] text-right">Date Modified</span>
      </div>
      <ul className="py-1">
        {card.items.map((item) => {
          const openable = Boolean(item.path || item.url);
          return (
            <li key={`${item.path ?? item.url ?? item.name}`}>
              <button
                type="button"
                disabled={!openable}
                onClick={() => onOpenItem(item)}
                title={item.path ?? item.name}
                className="grid w-full grid-cols-[auto_1fr_auto_auto] items-center gap-x-2.5 px-3 py-[5px] text-left text-[12px] transition hover:bg-white/[0.07] disabled:cursor-default disabled:hover:bg-transparent"
              >
                <DocumentGlyph folder={item.folder} />
                <span className="truncate">{item.name}</span>
                <span className="w-14 text-right text-[11px] text-white/45">{formatFileSize(item.sizeBytes)}</span>
                <span className="w-[72px] text-right text-[11px] text-white/45">{formatModified(item.modifiedIso)}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {more > 0 && <p className="px-3 pb-2 text-[11px] text-white/40">+ {more} more</p>}
    </article>
  );
}

// -- email results --------------------------------------------------------

export function EmailListCardView({
  card,
  onOpenItem,
  onClose,
}: {
  card: NotchEmailListCard;
  onOpenItem: (item: NotchEmailItem) => void;
  onClose: () => void;
}) {
  const more = card.total - card.items.length;
  return (
    <article className={`${CARD} ring-1 ring-white/10`} aria-label={card.title}>
      <header className="flex items-center gap-2 px-3 pb-1.5 pt-2.5 text-[13px] font-semibold">
        <GmailMark />
        {card.title}
        <span className="font-normal text-white/45">· {card.total}</span>
        <CloseButton label="Close the results" onClick={onClose} />
      </header>
      <ul className="pb-1">
        {card.items.map((item) => (
          <li key={item.messageId}>
            <button
              type="button"
              onClick={() => onOpenItem(item)}
              className="block w-full px-3 py-1.5 text-left transition hover:bg-white/[0.07]"
            >
              <span className="flex items-baseline justify-between gap-3">
                <span className="truncate text-[12.5px] font-semibold">{item.from}</span>
                <span className="shrink-0 text-[10.5px] text-white/40">{formatModified(item.receivedIso)}</span>
              </span>
              <span className="block truncate text-[12px] text-white/85">{item.subject}</span>
              {item.snippet && <span className="block truncate text-[11px] text-white/40">{item.snippet}</span>}
            </button>
          </li>
        ))}
      </ul>
      {more > 0 && <p className="px-3 pb-2 text-[11px] text-white/40">+ {more} more in Gmail</p>}
    </article>
  );
}

// -- other approvals ------------------------------------------------------

export function ApprovalCardView({
  card,
  busy,
  error,
  onConfirm,
  onDecline,
}: {
  card: NotchApprovalCard;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onDecline: () => void;
}) {
  const pending = card.status === "pending";
  const working = card.status === "working" || busy;
  return (
    <article className={`${CARD} ${pending ? GLOW : "ring-1 ring-white/10"}`} aria-label={card.title}>
      <header className={HEADER}>
        {card.title}
        {pending && <CloseButton label="Decline" onClick={onDecline} />}
      </header>
      <ul className="space-y-1 px-3 py-2.5 text-[12.5px] leading-5 text-white/90">
        {card.lines.map((line) => (
          <li key={line} className="break-words">{line}</li>
        ))}
      </ul>
      {error && <CardError message={error} />}
      {card.status === "failed" && <CardError message={card.message ?? "That did not go through."} />}
      <footer className="flex items-center justify-between gap-3 px-3 pb-3">
        {pending || working ? (
          <>
            <button type="button" className={QUIET} disabled={working} onClick={onDecline}>
              Not now
            </button>
            <button type="button" className={PRIMARY} disabled={working} onClick={onConfirm}>
              {working ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
              Approve
            </button>
          </>
        ) : card.status === "done" ? (
          <span className="flex items-center gap-1.5 text-[12px] font-medium text-emerald-300">
            <Check className="h-3.5 w-3.5" aria-hidden="true" /> {card.message ?? "Done"}
          </span>
        ) : card.status === "declined" ? (
          <span className="text-[12px] text-white/50">Not approved</span>
        ) : null}
      </footer>
    </article>
  );
}

// -- notices --------------------------------------------------------------

export function NoticeCardView({
  card,
  onOpenLink,
  onClose,
}: {
  card: NotchNoticeCard;
  onOpenLink: (url: string) => void;
  onClose: () => void;
}) {
  return (
    <article className={`${CARD} ring-1 ${card.tone === "warning" ? "ring-amber-300/30" : "ring-white/10"}`} aria-label={card.title}>
      <header className="flex items-center gap-2 px-3 pb-1 pt-2.5 text-[13px] font-semibold">
        {card.tone === "warning" ? <AlertTriangle className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" /> : null}
        {card.title}
        <CloseButton label="Dismiss" onClick={onClose} />
      </header>
      <p className="px-3 pb-3 text-[12.5px] leading-5 text-white/75">{card.message}</p>
      {card.actionHref && card.actionLabel && (
        <div className="px-3 pb-3">
          <button type="button" className={PRIMARY} onClick={() => onOpenLink(card.actionHref!)}>
            {card.actionLabel}
          </button>
        </div>
      )}
    </article>
  );
}

export function ReminderSetCardView({ card }: { card: NotchReminderSetCard }) {
  return (
    <article className={`${CARD} ring-1 ring-white/10`} aria-label="Reminder set">
      <div className="flex items-center gap-2.5 px-3 py-2.5">
        <BellTile className="h-6 w-6" />
        <div className="min-w-0">
          <p className="truncate text-[13px] font-semibold">{card.text}</p>
          <p className="text-[11px] text-white/50">I’ll remind you {formatReminderTime(card.remindIso).toLowerCase()}</p>
        </div>
      </div>
    </article>
  );
}
