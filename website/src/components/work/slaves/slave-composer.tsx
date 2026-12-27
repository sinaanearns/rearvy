"use client";

import { useRef, useState } from "react";
import { ArrowUp, Mic, MicOff, Paperclip, ShieldCheck, SlidersHorizontal, Square, X, Zap } from "lucide-react";

import { formatChatAttachmentSize, type ChatAttachment } from "@/lib/chat/attachments";
import { cn } from "@/lib/utils";
import type { CoworkerStartMode } from "@/lib/work/coworkers/coworker-start";
import { explicitlyRequestsWorkerSchedule } from "@/lib/work/coworkers/coworker-scheduling";
import { useSpeechDictation } from "./use-speech-dictation";

/** `chat` answers in the thread like a normal assistant; the rest start a task. */
export type SlaveSendMode = CoworkerStartMode | "chat";

export type WorkOptions = {
  mode: SlaveSendMode;
  intervalMinutes: number;
  /** AI spend ceiling in whole dollars. Zero means no ceiling. */
  modelBudgetDollars: number;
  /**
   * `ask` asks before anything that changes something. `full` just does the
   * routine work and only asks about critical things. Not available for a
   * one-off draft, which is reviewed before it runs anyway.
   */
  accessLevel: "ask" | "full";
};

export const DEFAULT_WORK_OPTIONS: WorkOptions = {
  mode: "chat",
  intervalMinutes: 60,
  modelBudgetDollars: 0,
  accessLevel: "ask",
};

type Props = {
  name: string;
  draft: string;
  onDraftChange: (value: string) => void;
  options: WorkOptions;
  onOptionsChange: (options: WorkOptions) => void;
  /** A reply is being written. The box stays usable: a new message is queued and goes out afterwards. */
  busy: boolean;
  /** Messages waiting for the current reply to finish, oldest first. */
  queued: { id: string; label: string }[];
  onRemoveQueued: (id: string) => void;
  /** Stops the reply being written. Queued messages then go out in order. */
  onStop: () => void;
  /** Files already uploaded for this message. */
  attachments: ChatAttachment[];
  uploading: boolean;
  onAttach: (files: File[]) => void;
  onRemoveAttachment: (id: string) => void;
  error: string | null;
  onSubmit: () => void;
};

/**
 * The message box. One box, no mode to pick: a new job is added next to the
 * ones the worker already has, "remove promo" removes that job, and a question
 * is simply answered.
 */
export function SlaveComposer({
  name,
  draft,
  onDraftChange,
  options,
  onOptionsChange,
  busy,
  queued,
  onRemoveQueued,
  onStop,
  attachments,
  uploading,
  onAttach,
  onRemoveAttachment,
  error,
  onSubmit,
}: Props) {
  const [showOptions, setShowOptions] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const working = true;
  const schedulingRequested = explicitlyRequestsWorkerSchedule(draft);
  // While a reply is being written, sending queues the message instead of being blocked.
  const canSend = (draft.trim().length > 0 || attachments.length > 0) && !uploading;
  // Words are added to the draft as they are heard; nothing is sent until the
  // person presses send.
  const dictation = useSpeechDictation((text) =>
    onDraftChange(draft.trim() ? `${draft.trimEnd()} ${text}` : text)
  );

  return (
    <div className="border-t border-border/70 bg-background px-4 pb-4 pt-3 sm:px-6">
      <div className="mx-auto max-w-3xl">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          {working && options.mode !== "manual" ? (
            <div
              role="radiogroup"
              aria-label="How much it may do without asking"
              className="inline-flex rounded-lg bg-muted p-0.5 text-xs"
            >
              {(
                [
                  { id: "ask", label: "Ask first", Icon: ShieldCheck },
                  { id: "full", label: "Full access", Icon: Zap },
                ] as const
              ).map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={options.accessLevel === id}
                  onClick={() => onOptionsChange({ ...options, accessLevel: id })}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    options.accessLevel === id
                      ? id === "full"
                        ? "bg-amber-500/15 text-foreground shadow-sm"
                        : "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <Icon className="size-3.5" aria-hidden />
                  {label}
                </button>
              ))}
            </div>
          ) : null}
          <button
            type="button"
            onClick={() => setShowOptions((value) => !value)}
            aria-expanded={showOptions}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <SlidersHorizontal className="size-3.5" aria-hidden />
            Options
          </button>
        </div>

        {working && showOptions ? (
          <div className="mb-2 grid gap-3 rounded-lg border border-border/70 bg-card p-3 text-sm sm:grid-cols-3">
            <label className="space-y-1">
              <span className="text-xs font-medium">How it runs</span>
              <select
                className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                value={options.mode}
                onChange={(event) =>
                  onOptionsChange({ ...options, mode: event.target.value as SlaveSendMode })
                }
              >
                <option value="chat">Answer me directly</option>
                <option value="continuous">Keep working until I stop it</option>
                {schedulingRequested ? <option value="interval">Check in on a schedule</option> : null}
                <option value="manual">Draft a plan for me to review</option>
              </select>
            </label>
            {schedulingRequested && options.mode === "interval" ? (
              <label className="space-y-1">
                <span className="text-xs font-medium">Minutes between check-ins</span>
                <input
                  type="number"
                  min={15}
                  max={10080}
                  className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                  value={options.intervalMinutes}
                  onChange={(event) =>
                    onOptionsChange({ ...options, intervalMinutes: Number(event.target.value) })
                  }
                />
              </label>
            ) : null}
            {options.mode !== "chat" ? (
            <label className="space-y-1">
              <span className="text-xs font-medium">AI spend limit (USD)</span>
              <input
                type="number"
                min={0}
                step="1"
                className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                value={options.modelBudgetDollars}
                onChange={(event) =>
                  onOptionsChange({ ...options, modelBudgetDollars: Number(event.target.value) })
                }
              />
              <span className="block text-[11px] text-muted-foreground">
                {options.modelBudgetDollars > 0
                  ? "It stops when it reaches this."
                  : "0 means no ceiling."}
              </span>
            </label>
            ) : null}
          </div>
        ) : null}

        {queued.length > 0 ? (
          <ul aria-label="Queued messages" className="mb-2 space-y-1">
            {queued.map((item, index) => (
              <li
                key={item.id}
                className="flex items-center gap-2 rounded-lg border border-border/70 bg-muted/50 px-2.5 py-1.5 text-xs"
              >
                <span className="shrink-0 text-muted-foreground">{index === 0 ? "Next" : "Queued"}</span>
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                <button
                  type="button"
                  onClick={() => onRemoveQueued(item.id)}
                  aria-label={`Remove queued message: ${item.label}`}
                  className="shrink-0 rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X className="size-3.5" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        ) : null}

        <div
          className={cn(
            "rounded-2xl border bg-card transition-colors focus-within:border-ring/60",
            working ? "border-emerald-500/40" : "border-border"
          )}
        >
          <label htmlFor="slave-message" className="sr-only">
            {`Message ${name}`}
          </label>
          <textarea
            id="slave-message"
            value={draft}
            onChange={(event) => onDraftChange(event.target.value)}
            rows={2}
            placeholder={
              options.mode === "chat"
                ? `Message ${name}…`
                : `Give ${name} a job, say "remove promo" to drop one, or ask a question…`
            }
            className="block max-h-48 min-h-[3.25rem] w-full resize-none bg-transparent px-3.5 pb-1 pt-3 text-sm leading-6 outline-none placeholder:text-muted-foreground "
            onKeyDown={(event) => {
              // Escape stops the reply being written, the same as the Stop button.
              if (event.key === "Escape" && busy) {
                event.preventDefault();
                onStop();
                return;
              }
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (canSend) onSubmit();
              }
            }}
          />
          {attachments.length > 0 || uploading ? (
            <ul className="flex flex-wrap gap-1.5 px-3 pb-1" aria-label="Attached files">
              {attachments.map((file) => (
                <li
                  key={file.id}
                  className="inline-flex max-w-full items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs"
                >
                  <span className="truncate">{file.name}</span>
                  <span className="shrink-0 text-muted-foreground">
                    {formatChatAttachmentSize(file.size)}
                  </span>
                  <button
                    type="button"
                    onClick={() => onRemoveAttachment(file.id)}
                    aria-label={`Remove ${file.name}`}
                    className="shrink-0 rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <X className="size-3" aria-hidden />
                  </button>
                </li>
              ))}
              {uploading ? (
                <li className="px-1 py-1 text-xs text-muted-foreground">Uploading...</li>
              ) : null}
            </ul>
          ) : null}
          <div className="flex items-center justify-between gap-2 px-2.5 pb-2">
            <input
              ref={fileInput}
              type="file"
              multiple
              hidden
              accept="image/png,image/jpeg,image/webp,image/gif,application/pdf,text/plain,text/markdown,text/csv,application/json,.docx,.xlsx,.md,.csv"
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                event.target.value = "";
                if (files.length > 0) onAttach(files);
              }}
            />
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              disabled={uploading}
              aria-label="Attach a file"
              className="inline-flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
            >
              <Paperclip className="size-4" aria-hidden />
            </button>
            <span className="px-1 text-[11px] text-muted-foreground">
              {dictation.error ??
                (dictation.listening
                  ? "Listening… press the mic to stop"
                  : busy
                    ? "Enter to queue · Esc to stop · Shift+Enter for a new line"
                    : "Enter to send · Shift+Enter for a new line")}
            </span>
            {dictation.supported ? (
              <button
                type="button"
                onClick={dictation.toggle}
                aria-pressed={dictation.listening}
                aria-label={dictation.listening ? "Stop voice input" : "Speak your message"}
                className={cn(
                  "ml-auto inline-flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40",
                  dictation.listening && "bg-destructive/10 text-destructive hover:bg-destructive/15"
                )}
              >
                {dictation.listening ? (
                  <MicOff className="size-4" aria-hidden />
                ) : (
                  <Mic className="size-4" aria-hidden />
                )}
              </button>
            ) : null}
            {busy ? (
              <button
                type="button"
                onClick={onStop}
                aria-label="Stop"
                title="Stop (Esc)"
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border px-3 text-xs font-medium transition-colors hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Square className="size-3 fill-current" aria-hidden />
                Stop
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => {
                // Sending ends dictation so the microphone is never left open.
                dictation.stop();
                onSubmit();
              }}
              disabled={!canSend}
              aria-label={busy ? "Add to queue" : "Send"}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40",
                working
                  ? "bg-emerald-600 text-white hover:bg-emerald-600/90"
                  : "bg-primary text-primary-foreground hover:bg-primary/90"
              )}
            >
              {busy ? "Queue" : "Send"}
              <ArrowUp className="size-3.5" aria-hidden />
            </button>
          </div>
        </div>

        {error ? (
          <p role="alert" className="mt-2 text-xs text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
