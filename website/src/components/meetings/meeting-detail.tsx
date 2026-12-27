"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Check,
  Copy,
  Loader2,
  MessageSquare,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import { useConfirm } from "@/components/ui/confirm-dialog";
import { ChatMarkdown } from "@/components/chat/chat-markdown";
import { meetingsFetch } from "@/lib/meetings/meeting-api";
import { getMeetingBridge } from "@/lib/meetings/meeting-bridge";
import { localMeetings } from "@/lib/meetings/meeting-local";
import { turnsToTranscript } from "@/lib/meetings/meeting-model";
import type { MeetingQaMessage, MeetingSummary } from "@/lib/meetings/meeting-model";
import type { MeetingRecord } from "@/lib/meetings/meeting-store";
import { cn } from "@/lib/utils";

const POLL_MS = 5_000;

const SUGGESTED_PROMPTS = [
  "What are the key takeaways from this meeting?",
  "What did the speakers discuss in Hindi and English?",
  "What are the action items and next steps?",
  "Who was mentioned or contacted?",
];

function clock(ms: number) {
  const total = Math.floor(ms / 1000);
  const hours = Math.floor(total / 3600);
  const pair = (n: number) => String(n).padStart(2, "0");
  const rest = `${pair(Math.floor((total % 3600) / 60))}:${pair(total % 60)}`;
  return hours > 0 ? `${hours}:${rest}` : rest;
}

/** One meeting: its notes, transcript, and AI Q&A assistant. */
export function MeetingDetail({ meetingId }: { meetingId: string }) {
  const router = useRouter();
  const { confirm, confirmDialog } = useConfirm();
  const [meeting, setMeeting] = useState<MeetingRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"notes" | "transcript" | "ask">("transcript");
  const [summarising, setSummarising] = useState(false);
  const [stopping, setStopping] = useState(false);
  const autoSummarised = useRef(false);

  // Q&A state
  const [qaMessages, setQaMessages] = useState<MeetingQaMessage[]>([]);
  const [questionInput, setQuestionInput] = useState("");
  const [asking, setAsking] = useState(false);
  const [copiedAnswerId, setCopiedAnswerId] = useState<string | null>(null);
  const qaEndRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    try {
      const found = await localMeetings.get(meetingId);
      if (!found) {
        setError("Meeting not found on this device.");
        return;
      }
      setMeeting(found);
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load this meeting.");
    }
  }, [meetingId]);

  useEffect(() => {
    void load();
  }, [load]);

  const recording = meeting?.status === "recording";
  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [recording, load]);

  const summarise = useCallback(async () => {
    setSummarising(true);
    try {
      const current = await localMeetings.get(meetingId);
      if (!current) throw new Error("Meeting not found on this device.");
      if (current.turns.length === 0) {
        toast.info("No speech captured yet to summarise.");
        return;
      }
      // The transcript goes to the AI once to be summarised in English; nothing is stored in the cloud.
      const payload = await meetingsFetch("/api/meetings/summary", {
        method: "POST",
        body: JSON.stringify({ turns: current.turns }),
      });
      const updated = await localMeetings.update(meetingId, { summary: payload.summary as MeetingSummary });
      setMeeting(updated);
      setTab("notes");
      toast.success("Notes generated in English.");
    } catch (summaryError) {
      toast.error(summaryError instanceof Error ? summaryError.message : "Could not write the notes.");
    } finally {
      setSummarising(false);
    }
  }, [meetingId]);

  const stopRecording = useCallback(async () => {
    setStopping(true);
    try {
      await getMeetingBridge()?.stop?.().catch(() => undefined);
      const updated = await localMeetings.update(meetingId, { status: "complete" });
      setMeeting(updated);
      toast.success("Recording ended.");
      if (!updated.summary && updated.turns.length > 0) {
        void summarise();
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not stop recording.");
    } finally {
      setStopping(false);
    }
  }, [meetingId, summarise]);

  // Notes are written once, automatically, when a finished meeting has none.
  useEffect(() => {
    if (
      meeting &&
      meeting.status !== "recording" &&
      meeting.turns.length > 0 &&
      !meeting.summary &&
      !autoSummarised.current
    ) {
      autoSummarised.current = true;
      void summarise();
    }
  }, [meeting, summarise]);

  const askQuestion = useCallback(
    async (qText?: string) => {
      const q = (qText ?? questionInput).trim();
      if (!q || asking) return;
      if (!meeting || meeting.turns.length === 0) {
        toast.info("No transcript available to ask questions about.");
        return;
      }

      const userMsg: MeetingQaMessage = {
        id: `user-${Date.now()}`,
        role: "user",
        content: q,
        createdAt: new Date().toISOString(),
      };

      setQaMessages((prev) => [...prev, userMsg]);
      setQuestionInput("");
      setAsking(true);

      try {
        const payload = await meetingsFetch("/api/meetings/ask", {
          method: "POST",
          body: JSON.stringify({
            turns: meeting.turns,
            summary: meeting.summary ?? null,
            question: q,
            history: qaMessages.slice(-6).map((m) => ({ role: m.role, content: m.content })),
          }),
        });

        const assistantMsg: MeetingQaMessage = {
          id: `assistant-${Date.now()}`,
          role: "assistant",
          content: String(payload.answer || "No response received."),
          createdAt: new Date().toISOString(),
        };
        setQaMessages((prev) => [...prev, assistantMsg]);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Failed to get an answer.");
      } finally {
        setAsking(false);
      }
    },
    [asking, meeting, qaMessages, questionInput]
  );

  useEffect(() => {
    if (tab === "ask") {
      qaEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [tab, qaMessages, asking]);

  async function remove() {
    const ok = await confirm({
      title: "Delete this meeting?",
      description: "Its transcript and notes are permanently deleted from this device. This cannot be undone.",
      confirmLabel: "Delete",
      cancelLabel: "Keep it",
      destructive: true,
    });
    if (!ok) return;
    try {
      await localMeetings.remove(meetingId);
      router.push("/meetings");
    } catch (deleteError) {
      toast.error(deleteError instanceof Error ? deleteError.message : "Could not delete the meeting.");
    }
  }

  async function copyTranscript() {
    if (!meeting) return;
    try {
      await navigator.clipboard.writeText(turnsToTranscript(meeting.turns));
      toast.success("Transcript copied.");
    } catch {
      toast.error("Could not copy the transcript.");
    }
  }

  async function copyNotes() {
    if (!meeting?.summary) return;
    const text = [
      `# ${meeting.title} - Notes`,
      new Date(meeting.startedAt).toLocaleString(),
      "",
      "## Overview",
      meeting.summary.overview,
      "",
      meeting.summary.keyPoints.length > 0
        ? `## Key Points\n${meeting.summary.keyPoints.map((k) => `- ${k}`).join("\n")}\n`
        : "",
      meeting.summary.decisions.length > 0
        ? `## Decisions\n${meeting.summary.decisions.map((d) => `- ${d}`).join("\n")}\n`
        : "",
      meeting.summary.actionItems.length > 0
        ? `## Action Items\n${meeting.summary.actionItems
            .map((a) => `- ${a.task}${a.owner ? ` (${a.owner})` : ""}`)
            .join("\n")}\n`
        : "",
    ]
      .filter(Boolean)
      .join("\n");
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Notes copied.");
    } catch {
      toast.error("Could not copy the notes.");
    }
  }

  async function copyAnswer(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedAnswerId(id);
      toast.success("Answer copied.");
      setTimeout(() => setCopiedAnswerId(null), 2000);
    } catch {
      toast.error("Could not copy answer.");
    }
  }

  if (error) {
    return (
      <div className="mx-auto max-w-3xl py-10">
        <p role="alert" className="text-sm text-destructive">{error}</p>
        <Link href="/meetings" className="mt-3 inline-block text-sm underline">Back to meetings</Link>
      </div>
    );
  }
  if (!meeting) {
    return (
      <div className="mx-auto flex max-w-3xl items-center gap-2 py-10 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden /> Loading…
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5 animate-in fade-in duration-500">
      <div>
        <Link href="/meetings" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-3.5" aria-hidden /> Meetings
        </Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-semibold">{meeting.title}</h1>
            <p className="mt-1 text-xs text-muted-foreground">
              {new Date(meeting.startedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
              {meeting.sourceApp ? ` · ${meeting.sourceApp}` : ""}
              {recording ? " · recording now" : ""}
              {" · saved on this device only"}
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {recording && (
              <button
                type="button"
                onClick={() => void stopRecording()}
                disabled={stopping}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-400 hover:bg-red-500/20 disabled:opacity-50"
              >
                {stopping ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Square className="size-3.5 fill-current" aria-hidden />}
                Stop recording
              </button>
            )}
            <button
              type="button"
              onClick={() => void copyTranscript()}
              disabled={meeting.turns.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border/70 px-3 py-1.5 text-xs font-medium hover:bg-accent disabled:opacity-50"
            >
              <Copy className="size-3.5" aria-hidden /> Copy transcript
            </button>
            {meeting.summary && (
              <button
                type="button"
                onClick={() => void copyNotes()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border/70 px-3 py-1.5 text-xs font-medium hover:bg-accent"
              >
                <Copy className="size-3.5" aria-hidden /> Copy notes
              </button>
            )}
            <button
              type="button"
              onClick={() => void summarise()}
              disabled={summarising || meeting.turns.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border/70 px-3 py-1.5 text-xs font-medium hover:bg-accent disabled:opacity-50"
            >
              {summarising ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Sparkles className="size-3.5" aria-hidden />}
              {meeting.summary ? "Rewrite notes" : "Write notes"}
            </button>
            <button
              type="button"
              onClick={() => void remove()}
              aria-label="Delete meeting"
              className="inline-flex items-center rounded-lg border border-border/70 px-2.5 py-1.5 text-destructive hover:bg-destructive/10"
            >
              <Trash2 className="size-3.5" aria-hidden />
            </button>
          </div>
        </div>
      </div>

      <div role="tablist" className="flex gap-1 border-b border-border/70">
        {(["notes", "transcript", "ask"] as const).map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-sm font-medium capitalize",
              tab === id ? "border-foreground text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            {id === "ask" ? (
              <span className="inline-flex items-center gap-1.5">
                <MessageSquare className="size-3.5" aria-hidden /> Ask AI
              </span>
            ) : (
              id
            )}
          </button>
        ))}
      </div>

      {tab === "notes" ? (
        meeting.summary ? (
          <div className="space-y-6 text-sm leading-6">
            <div>
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Overview</h2>
              <p className="text-foreground/90">{meeting.summary.overview}</p>
            </div>
            {meeting.summary.keyPoints.length > 0 ? (
              <section>
                <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Key points</h2>
                <ul className="list-disc space-y-1.5 pl-5 text-foreground/90">
                  {meeting.summary.keyPoints.map((point, index) => <li key={index}>{point}</li>)}
                </ul>
              </section>
            ) : null}
            {meeting.summary.decisions.length > 0 ? (
              <section>
                <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Decisions</h2>
                <ul className="list-disc space-y-1.5 pl-5 text-foreground/90">
                  {meeting.summary.decisions.map((point, index) => <li key={index}>{point}</li>)}
                </ul>
              </section>
            ) : null}
            {meeting.summary.actionItems.length > 0 ? (
              <section>
                <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Action items</h2>
                <ul className="space-y-1.5 pl-5 text-foreground/90">
                  {meeting.summary.actionItems.map((item, index) => (
                    <li key={index} className="list-disc">
                      <span>{item.task}</span>
                      {item.owner ? <span className="text-muted-foreground"> — {item.owner}</span> : null}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            <div className="pt-2 border-t border-border/50">
              <button
                type="button"
                onClick={() => setTab("ask")}
                className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
              >
                <MessageSquare className="size-3.5" aria-hidden /> Have a question about these notes? Ask AI
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center py-12 text-center">
            <Sparkles className="size-8 text-muted-foreground/60 mb-3" aria-hidden />
            <p className="text-sm font-medium">
              {meeting.turns.length === 0
                ? recording
                  ? "Listening for speech…"
                  : "No speech was captured, so there is nothing to summarise."
                : summarising
                  ? "Writing the notes in English…"
                  : "No notes yet for this meeting."}
            </p>
            {meeting.turns.length > 0 && !summarising && (
              <p className="mt-1 text-xs text-muted-foreground max-w-sm">
                Generate an English summary, key points, decisions, and action items from what has been transcribed.
              </p>
            )}
            {meeting.turns.length > 0 && (
              <button
                type="button"
                onClick={() => void summarise()}
                disabled={summarising}
                className="mt-4 inline-flex items-center gap-2 rounded-lg bg-foreground px-4 py-2 text-xs font-semibold text-background hover:opacity-90 disabled:opacity-50 transition-opacity"
              >
                {summarising ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Sparkles className="size-3.5" aria-hidden />}
                Write notes in English
              </button>
            )}
          </div>
        )
      ) : tab === "transcript" ? (
        meeting.turns.length === 0 ? (
          <p className="py-8 text-center text-sm italic text-muted-foreground">
            {recording ? "Listening…" : "No speech was captured."}
          </p>
        ) : (
          <ol className="space-y-3">
            {meeting.turns.map((turn) => (
              <li key={turn.order} className="grid grid-cols-[3.25rem_1fr] gap-3 text-sm leading-6">
                <span className="pt-0.5 text-right text-xs tabular-nums text-muted-foreground">{clock(turn.startMs)}</span>
                <p>
                  <span className="font-medium">{turn.speaker}: </span>
                  {turn.text}
                </p>
              </li>
            ))}
          </ol>
        )
      ) : (
        /* tab === "ask" */
        <div className="space-y-4">
          {qaMessages.length === 0 ? (
            <div className="rounded-xl border border-border/70 bg-card/40 p-6 text-center space-y-4">
              <div className="mx-auto flex size-10 items-center justify-center rounded-full bg-secondary">
                <Sparkles className="size-5 text-foreground" aria-hidden />
              </div>
              <div className="max-w-md mx-auto space-y-1">
                <h3 className="text-sm font-semibold">Ask anything about this meeting</h3>
                <p className="text-xs text-muted-foreground">
                  AI answers grounded directly in the transcript. Non-English and mixed discussions (like Hindi or Hinglish) are translated and explained in clear English.
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-2 pt-2">
                {SUGGESTED_PROMPTS.map((prompt, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => void askQuestion(prompt)}
                    disabled={asking || meeting.turns.length === 0}
                    className="rounded-full border border-border/70 bg-secondary/50 px-3 py-1.5 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors disabled:opacity-50 text-left"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setQaMessages([])}
                  className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
                >
                  <RotateCcw className="size-3" aria-hidden /> Clear conversation
                </button>
              </div>
              <div className="space-y-4">
                {qaMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={cn(
                      "flex flex-col text-sm leading-6",
                      msg.role === "user" ? "items-end" : "items-start"
                    )}
                  >
                    <div
                      className={cn(
                        "rounded-xl px-4 py-3 max-w-[85%]",
                        msg.role === "user"
                          ? "bg-secondary text-foreground font-medium"
                          : "border border-border/70 bg-card/60 text-foreground/95 space-y-2"
                      )}
                    >
                      {msg.role === "assistant" ? (
                        <>
                          <ChatMarkdown content={msg.content} />
                          <div className="flex justify-end pt-1">
                            <button
                              type="button"
                              onClick={() => void copyAnswer(msg.id, msg.content)}
                              className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground transition-colors"
                              title="Copy answer"
                            >
                              {copiedAnswerId === msg.id ? (
                                <>
                                  <Check className="size-3 text-emerald-500" aria-hidden /> Copied
                                </>
                              ) : (
                                <>
                                  <Copy className="size-3" aria-hidden /> Copy
                                </>
                              )}
                            </button>
                          </div>
                        </>
                      ) : (
                        <p className="whitespace-pre-wrap">{msg.content}</p>
                      )}
                    </div>
                  </div>
                ))}
                {asking && (
                  <div className="flex items-center gap-2 text-xs text-muted-foreground py-2 pl-2">
                    <Loader2 className="size-3.5 animate-spin" aria-hidden />
                    Analyzing transcript and answering in English…
                  </div>
                )}
                <div ref={qaEndRef} />
              </div>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void askQuestion();
            }}
            className="flex items-center gap-2 pt-2 border-t border-border/70"
          >
            <input
              type="text"
              value={questionInput}
              onChange={(e) => setQuestionInput(e.target.value)}
              placeholder="Ask a question about this meeting…"
              disabled={asking || meeting.turns.length === 0}
              className="flex-1 rounded-lg border border-border/70 bg-secondary/30 px-3.5 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-foreground disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={asking || !questionInput.trim() || meeting.turns.length === 0}
              className="inline-flex items-center justify-center rounded-lg bg-foreground px-3.5 py-2 text-xs font-semibold text-background hover:opacity-90 disabled:opacity-40 transition-opacity"
              aria-label="Send question"
            >
              {asking ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" aria-hidden />}
            </button>
          </form>
        </div>
      )}

      {confirmDialog}
    </div>
  );
}
