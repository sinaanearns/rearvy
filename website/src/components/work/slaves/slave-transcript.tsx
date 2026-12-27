"use client";

import { useEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";
import type { AgentTimelineItem } from "@/lib/work/agent/agent-conversation";
import type { Slave } from "./slave-api";
import { toUserFacingError } from "@/lib/work/user-facing-error";
import { ChatAttachmentList } from "@/components/chat/chat-attachment-list";
import { ChatMarkdown } from "@/components/chat/chat-markdown";
import type { ChatAttachment } from "@/lib/chat/attachments";
import { LinkifiedText } from "./linkified-text";
import { SlaveAvatar } from "./slave-avatar";

const CYCLE_LABEL: Record<NonNullable<AgentTimelineItem["cycle_status"]>, string> = {
  queued: "Getting started",
  running: "Working",
  awaiting_action_approval: "Waiting for your approval",
  waiting_external: "Waiting for a result",
  completed: "Worked on",
  failed: "Ran into a problem, trying another way",
  skipped: "Changed approach",
};

function timeLabel(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date)
    : "";
}

function dayKey(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toDateString() : "";
}

function dayLabel(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const today = new Date();
  const yesterday = new Date(today.getTime() - 86_400_000);
  if (date.toDateString() === today.toDateString()) return "Today";
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date);
}

/**
 * One line for one thing the worker did, with the detail behind a disclosure so
 * the transcript keeps a single-line rhythm. A working line shimmers; a problem
 * is amber; a stop is muted.
 */
function WorkLine({ item }: { item: AgentTimelineItem }) {
  const status = item.cycle_status ?? "completed";
  const tone =
    status === "failed"
      ? "text-amber-700 dark:text-amber-400"
      : status === "awaiting_action_approval"
        ? "text-amber-700 dark:text-amber-400"
        : "text-muted-foreground";
  const running = status === "running" || status === "queued" || status === "waiting_external";
  // The server prefixes the task title: "Title: detail". Split it back out.
  const colon = item.text.indexOf(": ");
  const title = colon > 0 && colon < 120 ? item.text.slice(0, colon) : null;
  const detail = colon > 0 && colon < 120 ? item.text.slice(colon + 2) : item.text;

  return (
    <details className="group my-1.5 min-w-0">
      <summary className="flex cursor-pointer list-none items-baseline gap-1.5 text-sm">
        <span
          aria-hidden
          className="shrink-0 text-xs text-muted-foreground transition-transform group-open:rotate-90"
        >
          ▸
        </span>
        <span className={cn("shrink-0", tone, running && "animate-pulse motion-reduce:animate-none")}>
          {CYCLE_LABEL[status]}
        </span>
        {title ? <span className="truncate text-muted-foreground/80">{title}</span> : null}
      </summary>
      <div className="mt-1.5 max-h-72 overflow-auto border-l border-border pl-3 text-xs leading-5 text-muted-foreground">
        <p className="whitespace-pre-wrap break-words">
          <LinkifiedText text={toUserFacingError(detail)} />
        </p>
        <time dateTime={item.created_at} className="mt-1 block text-[11px] opacity-70">
          {timeLabel(item.created_at)}
        </time>
      </div>
    </details>
  );
}

/** The owner's message. Also used for one that is sent but not yet saved, so it shows at once. */
function UserBubble({
  text,
  attachments,
  taskTitle = null,
}: {
  text: string;
  attachments?: ChatAttachment[];
  taskTitle?: string | null;
}) {
  return (
    <div className="max-w-[min(85%,38rem)] rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-primary-foreground">
      {text ? <p className="whitespace-pre-wrap break-words text-sm leading-6">{text}</p> : null}
      {attachments?.length ? (
        <ChatAttachmentList attachments={attachments} tone="outgoing" className="mt-2" />
      ) : null}
      {taskTitle ? <p className="mt-1 text-[11px] opacity-70">Task: {taskTitle}</p> : null}
    </div>
  );
}

function Message({
  item,
  slave,
  taskTitle,
  unanswered,
  onRetry,
}: {
  item: AgentTimelineItem;
  slave: Slave;
  taskTitle: string | null;
  /** A saved message that never got a reply, such as when the model was briefly down. */
  unanswered: boolean;
  onRetry: (item: AgentTimelineItem) => void;
}) {
  if (item.role === "user") {
    return (
      <div className="flex flex-col items-end gap-1">
        <UserBubble text={item.text} attachments={item.attachments} taskTitle={taskTitle} />
        {unanswered ? (
          <button
            type="button"
            onClick={() => onRetry(item)}
            className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            No reply yet. Check again
          </button>
        ) : null}
      </div>
    );
  }
  return (
    <div className="flex items-start gap-2.5">
      <SlaveAvatar name={slave.name} seed={slave.avatar_seed} size={26} className="mt-0.5" />
      <div className="min-w-0 max-w-[min(90%,42rem)]">
        <div className="break-words text-sm leading-6">
          <ChatMarkdown content={toUserFacingError(item.text)} />
        </div>
        <time dateTime={item.created_at} className="mt-0.5 block text-[11px] text-muted-foreground/70">
          {timeLabel(item.created_at)}
        </time>
      </div>
    </div>
  );
}

export function SlaveTranscript({
  items,
  slave,
  taskTitles,
  loading,
  pendingReply,
  pendingMessage = null,
  onRetry,
}: {
  items: AgentTimelineItem[];
  slave: Slave;
  taskTitles: Map<string, string>;
  loading: boolean;
  pendingReply: boolean;
  /** A message that was just sent and may not be saved yet; shown immediately. */
  pendingMessage?: { clientId: string; text: string; attachments?: ChatAttachment[] } | null;
  onRetry: (item: AgentTimelineItem) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  // A coarse clock so "no reply yet" can appear without calling Date.now in render.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const node = scroller.current;
    if (node && pinned.current) node.scrollTop = node.scrollHeight;
  }, [items, pendingReply, pendingMessage]);

  let lastDay = "";
  return (
    <div
      ref={scroller}
      onScroll={(event) => {
        const node = event.currentTarget;
        pinned.current = node.scrollHeight - node.scrollTop - node.clientHeight < 80;
      }}
      className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6"
      aria-live="polite"
      aria-relevant="additions text"
      aria-busy={loading}
    >
      <div className="mx-auto flex max-w-3xl flex-col gap-3">
        {loading ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Loading…</p>
        ) : (
          items.map((item) => {
            const day = dayKey(item.created_at);
            const showDay = day !== "" && day !== lastDay;
            if (showDay) lastDay = day;
            return (
              <div key={item.id} className="flex flex-col gap-3">
                {showDay ? (
                  <p className="pt-2 text-center text-[11px] font-medium uppercase tracking-wide text-muted-foreground/70">
                    {dayLabel(item.created_at)}
                  </p>
                ) : null}
                {item.kind === "work_update" ? (
                  <WorkLine item={item} />
                ) : (
                  <Message
                    item={item}
                    slave={slave}
                    taskTitle={item.mission_id ? (taskTitles.get(item.mission_id) ?? null) : null}
                    unanswered={
                      item.role === "user" &&
                      item.client_id !== null &&
                      !pendingReply &&
                      now - new Date(item.created_at).getTime() > 20_000 &&
                      !items.some((other) => other.reply_to === item.id)
                    }
                    onRetry={onRetry}
                  />
                )}
              </div>
            );
          })
        )}
        {pendingMessage && !items.some((item) => item.client_id === pendingMessage.clientId) ? (
          <div className="flex flex-col items-end gap-1">
            <UserBubble text={pendingMessage.text} attachments={pendingMessage.attachments} />
          </div>
        ) : null}
        {pendingReply ? (
          <div className="flex items-center gap-2.5" role="status">
            <SlaveAvatar name={slave.name} seed={slave.avatar_seed} size={26} working />
            <span className="animate-pulse text-sm text-muted-foreground motion-reduce:animate-none">
              {slave.name} is thinking…
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
