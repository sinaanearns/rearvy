"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Monitor, Pause, Play, Settings2, X } from "lucide-react";
import { toast } from "sonner";

import { MissionActionApprovalQueue } from "@/components/work/mission-action-approval-queue";
import { selectChatAttachmentFiles } from "@/lib/chat/attachment-intake";
import {
  MAX_CHAT_ATTACHMENTS_PER_MESSAGE,
  MAX_CHAT_ATTACHMENT_SIZE_BYTES,
  formatChatAttachmentSize,
  type ChatAttachment,
} from "@/lib/chat/attachments";
import { cn } from "@/lib/utils";
import { missionBelongsTo } from "@/lib/work/coworkers/coworker-status";
import { COWORKER_LABEL } from "@/lib/work/coworkers/coworker-labels";
import { resolveWorkerSendMode } from "@/lib/work/coworkers/coworker-scheduling";
import { BOSS_INTRO, CEO_JOB_TEMPLATES, JOB_TEMPLATES } from "@/lib/work/coworkers/coworker-presets";
import { useBusinessRole } from "@/lib/business-accounts/use-business-role";
import { isComputerRequest } from "@/lib/work/agent/computer/desktop/computer-intent";
import { getWindowsComputerBridge, WINDOWS_TASK_EVENT } from "@/lib/work/agent/computer/windows/windows-bridge";
import { authFetch, isRecord, type Slave } from "./slave-api";
import { SlaveAvatar, StatusDot } from "./slave-avatar";
import { DEFAULT_WORK_OPTIONS, SlaveComposer, type WorkOptions } from "./slave-composer";
import {
  canSendNextQueued,
  enqueueMessage,
  queuedLabel,
  removeQueuedMessage,
  type QueuedMessage,
} from "./message-queue";
import { SlaveQuestions } from "./slave-questions";
import { SlaveTranscript } from "./slave-transcript";
import { useChannelConversation } from "./use-channel-conversation";
import type { SlaveWorkspace } from "./use-slave-workspace";


function timezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

type Props = {
  slave: Slave;
  workspace: SlaveWorkspace;
  computerOpen: boolean;
  onToggleComputer: () => void;
  onOpenSettings: () => void;
  className?: string;
};

export function SlaveChannel({
  slave,
  workspace,
  computerOpen,
  onToggleComputer,
  onOpenSettings,
  className,
}: Props) {
  const conversation = useChannelConversation(slave.id, workspace.statusOf(slave).state === "working");
  const [draft, setDraftState] = useState("");
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [options, setOptionsState] = useState<WorkOptions>(DEFAULT_WORK_OPTIONS);
  const setDraft = useCallback((text: string) => {
    setDraftState(text);
    setOptionsState((current) => ({ ...current, mode: resolveWorkerSendMode(current.mode, text) }));
  }, []);
  // Remember the last access choice on this device so it does not reset on every
  // visit. It is only a convenience: starting work always sends it explicitly.
  useEffect(() => {
    try {
      if (window.localStorage.getItem("slaves.accessLevel") === "full") {
        setOptionsState((current) => ({ ...current, accessLevel: "full" }));
      }
    } catch {
      // Storage can be blocked; the careful default stands.
    }
  }, []);
  const setOptions = useCallback((next: WorkOptions) => {
    setOptionsState({ ...next, mode: resolveWorkerSendMode(next.mode, draft) });
    try {
      window.localStorage.setItem("slaves.accessLevel", next.accessLevel);
    } catch {
      // Not remembering is fine.
    }
  }, [draft]);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  // Messages written while a reply is still being produced, sent in order afterwards.
  const [queue, setQueue] = useState<QueuedMessage<WorkOptions>[]>([]);
  const submitAbort = useRef<AbortController | null>(null);
  const stoppedRef = useRef(false);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const status = workspace.statusOf(slave);
  const myMissions = useMemo(
    () => workspace.missions.filter((mission) => missionBelongsTo(mission, slave.id, slave.is_default)),
    [workspace.missions, slave.id, slave.is_default]
  );
  const myRequests = useMemo(
    () =>
      workspace.actionRequests.filter((request) =>
        myMissions.some((mission) => mission.id === request.mission_id)
      ),
    [workspace.actionRequests, myMissions]
  );
  const taskTitles = useMemo(
    () => new Map(myMissions.map((mission) => [mission.id, mission.title])),
    [myMissions]
  );
  // Every job the worker still has: running, scheduled, waiting on you, or
  // stopped. Finished and removed jobs drop off.
  const openTasks = useMemo(
    () =>
      myMissions.filter(
        (mission) =>
          mission.status !== "completed" &&
          mission.status !== "canceled" &&
          mission.status !== "failed"
      ),
    [myMissions]
  );
  const [removingId, setRemovingId] = useState<string | null>(null);
  const canStop = status.state === "working" || status.state === "scheduled" || status.state === "needs_you";
  const canResume = status.state === "stopped";
  const hasEverything = conversation.items.length === 0 && !conversation.loading;
  // The default agent is the Boss: it talks to a CEO, so its starting jobs are executive ones.
  // An employee's own default agent is their Assistant and keeps the working jobs.
  const businessRole = useBusinessRole();
  const isBoss = Boolean(slave.is_default) && businessRole !== "employee";
  const startingJobs = isBoss ? CEO_JOB_TEMPLATES : JOB_TEMPLATES;

  const attach = useCallback(
    async (files: File[]) => {
      const { accepted, rejected } = selectChatAttachmentFiles(files, attachments.length);
      setStartError(
        rejected.length > 0
          ? rejected[0].reason === "size"
            ? `${rejected[0].file.name || "That file"} is larger than ${formatChatAttachmentSize(MAX_CHAT_ATTACHMENT_SIZE_BYTES)}.`
            : "You can attach up to five files to one message."
          : null
      );
      if (accepted.length === 0) return;
      setUploading(true);
      try {
        const uploaded: ChatAttachment[] = [];
        for (const file of accepted) {
          const form = new FormData();
          form.set("file", file);
          const result = await authFetch("/api/work/agent/attachments", { method: "POST", body: form });
          if (isRecord(result.attachment)) uploaded.push(result.attachment as ChatAttachment);
        }
        setAttachments((current) => [...current, ...uploaded].slice(0, MAX_CHAT_ATTACHMENTS_PER_MESSAGE));
      } catch (error) {
        setStartError(error instanceof Error ? error.message : "Could not attach that file.");
      } finally {
        setUploading(false);
      }
    },
    [attachments.length]
  );

  /**
   * Sends one message now. A message typed in the box leaves it the moment it
   * is sent, like any chat; if it cannot be sent it comes back, unless the
   * owner has already started typing something new.
   */
  const deliver = useCallback(
    async (item: { text: string; attachments: ChatAttachment[]; options: WorkOptions }, fromDraft: boolean) => {
      const text = item.text.trim();
      const mode = resolveWorkerSendMode(item.options.mode, text);
      if (!text && item.attachments.length === 0) return;
      // "Open Wispr Flow", "download VS Code": the Windows computer on this PC does it, in the panel, where it can be watched.
      if (fromDraft && item.attachments.length === 0 && isComputerRequest(text)) {
        const bridge = getWindowsComputerBridge();
        const state = bridge ? await bridge.status().then((status) => status.state).catch(() => null) : null;
        if (state === "ready") {
          draftRef.current = "";
          setDraft("");
          if (!computerOpen) onToggleComputer();
          window.setTimeout(() => window.dispatchEvent(new CustomEvent(WINDOWS_TASK_EVENT, { detail: { instruction: text } })), computerOpen ? 0 : 900);
          toast.message("Doing that on your Windows computer. Watch it on the right.");
          return;
        }
      }
      const controller = new AbortController();
      submitAbort.current = controller;
      stoppedRef.current = false;
      setStartError(null);
      setStarting(true);
      const clientId = crypto.randomUUID();
      if (fromDraft) {
        draftRef.current = "";
        setDraft("");
        setAttachments([]);
      }
      // A message that could not be sent goes back into an empty box rather than being lost.
      const giveBack = () => {
        if (draftRef.current.trim()) return;
        setDraft(item.text);
        setAttachments(item.attachments);
      };
      try {
        if (item.attachments.length > 0) {
          // Files go to the conversation, which answers about them. Starting a
          // job from a message is a separate step with its own review.
          const ok = await conversation.send({
            clientId,
            text: text || "Please look at the attached file.",
            missionId: null,
            respondDirectly: true,
            accessLevel: item.options.accessLevel,
            attachments: item.attachments,
          });
          if (!ok && !stoppedRef.current) giveBack();
          return;
        }
        // One box: the server reads the message and adds a job, removes one, or
        // says it is a question, which then goes to the conversation as before.
        const result = await authFetch(`/api/work/coworkers/${encodeURIComponent(slave.id)}/instruct`, {
          method: "POST",
          signal: controller.signal,
          body: JSON.stringify({
            text,
            mode,
            intervalMinutes: mode === "interval" ? item.options.intervalMinutes : undefined,
            modelCostLimitCents: Math.max(0, Math.round(item.options.modelBudgetDollars * 100)),
            // Sending a job from this box is the owner's consent that it runs
            // until they stop it; the server requires it be explicit.
            acknowledgeContinuous: mode === "continuous" ? true : undefined,
            // Picking Full access in the visible switch is the owner's consent
            // that routine work runs without asking; the server requires it.
            ...(item.options.accessLevel === "full" && mode !== "manual" && mode !== "chat"
              ? { accessLevel: "full", acknowledgeFullAccess: true }
              : {}),
            timezone: timezone(),
            clientId,
          }),
        });
        if (result.action === "answer") {
          const ok = await conversation.send({
            clientId,
            text,
            missionId: null,
            respondDirectly: mode === "chat",
            accessLevel: item.options.accessLevel,
          });
          // A stopped reply is already in the conversation, so its text does not come back.
          if (!ok && !stoppedRef.current) giveBack();
          return;
        }
        await Promise.all([workspace.reload(), conversation.refresh()]);
      } catch (error) {
        if (controller.signal.aborted) {
          // Stopped before the worker started: nothing was sent, so the text stays in the box.
          giveBack();
          await Promise.all([workspace.reload(), conversation.refresh()]);
          return;
        }
        giveBack();
        setStartError(error instanceof Error ? error.message : "Could not send that.");
      } finally {
        if (submitAbort.current === controller) submitAbort.current = null;
        setStarting(false);
      }
    },
    [conversation, setDraft, workspace, slave.id, computerOpen, onToggleComputer]
  );

  const replyInFlight = starting || conversation.sending;

  const submit = useCallback(() => {
    const text = draft.trim();
    if ((!text && attachments.length === 0) || uploading) return;
    if (!replyInFlight) {
      void deliver({ text, attachments, options }, true);
      return;
    }
    // A reply is still being written: queue this one instead of dropping it.
    const next = enqueueMessage(queue, { id: crypto.randomUUID(), text, attachments, options });
    if (!next) {
      setStartError("You can queue up to 5 messages. Wait for one to send, or remove one.");
      return;
    }
    setStartError(null);
    setQueue(next);
    setDraft("");
    setAttachments([]);
  }, [attachments, deliver, draft, options, queue, replyInFlight, setDraft, uploading]);

  /** Stops the reply being written. Queued messages stay queued and go out next, in order. */
  const stopReply = useCallback(() => {
    stoppedRef.current = true;
    submitAbort.current?.abort();
    conversation.stop();
  }, [conversation]);

  // Send the oldest queued message as soon as the worker is free.
  useEffect(() => {
    if (
      !canSendNextQueued({
        queued: queue.length,
        replyInFlight,
        replyPending: conversation.pending !== null,
        uploading,
        retired: Boolean(slave.retired_at),
      })
    ) {
      return;
    }
    const [next, ...rest] = queue;
    setQueue(rest);
    void deliver(next, false);
  }, [conversation.pending, deliver, queue, replyInFlight, slave.retired_at, uploading]);

  // Queued messages belong to this worker's conversation.
  useEffect(() => {
    setQueue([]);
  }, [slave.id]);

  const removeTask = useCallback(
    async (mission: { id: string; version: number }) => {
      setRemovingId(mission.id);
      setStartError(null);
      try {
        await authFetch(`/api/work/missions/${encodeURIComponent(mission.id)}`, {
          method: "PATCH",
          body: JSON.stringify({ action: "cancel", expectedVersion: mission.version }),
        });
        await Promise.all([workspace.reload(), conversation.refresh()]);
      } catch (error) {
        setStartError(error instanceof Error ? error.message : "Could not remove that task.");
      } finally {
        setRemovingId(null);
      }
    },
    [conversation, workspace]
  );

  return (
    <section
      aria-label={`${slave.name} conversation`}
      className={cn("flex h-full min-h-0 min-w-0 flex-col", className)}
    >
      <header className="flex min-h-14 flex-wrap items-center justify-between gap-2 border-b border-border/70 px-4 py-2 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <SlaveAvatar name={slave.name} seed={slave.avatar_seed} size={32} working={status.state === "working"} />
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold leading-5">{slave.name}</h1>
            <p className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
              <StatusDot state={status.state} label={status.label} />
              <span>{status.label}</span>
              {slave.title ? <span className="hidden truncate sm:inline">· {slave.title}</span> : null}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {canStop ? (
            <button
              type="button"
              onClick={() => void workspace.stop(slave)}
              disabled={workspace.busyMissionId !== null}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-2.5 text-xs font-medium transition-colors hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            >
              <Pause className="size-3.5" aria-hidden />
              Stop
            </button>
          ) : null}
          {canResume ? (
            <button
              type="button"
              onClick={() => void workspace.resume(slave)}
              disabled={workspace.busyMissionId !== null}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-2.5 text-xs font-medium transition-colors hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            >
              <Play className="size-3.5" aria-hidden />
              Resume
            </button>
          ) : null}
          <button
            type="button"
            onClick={onToggleComputer}
            aria-pressed={computerOpen}
            aria-label="Computer"
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              computerOpen && "bg-foreground/5 text-foreground"
            )}
          >
            <Monitor className="size-4" aria-hidden />
            <span className="hidden sm:inline">Computer</span>
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label={`${slave.name} settings`}
            className="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Settings2 className="size-4" aria-hidden />
          </button>
        </div>
      </header>

      {workspace.notice ? (
        <div role="status" className="border-b border-border/70 bg-amber-500/10 px-4 py-2 text-xs text-amber-800 dark:text-amber-300 sm:px-6">
          {workspace.notice}
        </div>
      ) : null}

      {hasEverything ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 overflow-y-auto px-6 py-8 text-center">
          <SlaveAvatar name={slave.name} seed={slave.avatar_seed} size={64} />
          <div className="space-y-1">
            <h2 className="text-lg font-semibold tracking-tight">I&apos;m {slave.name}.</h2>
            <p className="max-w-md text-sm text-muted-foreground">
              {slave.title
                ? `${slave.title}. `
                : isBoss
                  ? `${BOSS_INTRO} `
                  : `One of your ${COWORKER_LABEL.plural.toLowerCase()}. `}
              Give me a job and I&apos;ll keep working on it on my own until you stop me. Give me more
              and I&apos;ll work on them together; say &quot;remove promo&quot; to drop one, or just ask me a
              question. I&apos;ll always check with you before anything critical, like sending, spending
              or deleting.
            </p>
          </div>
          <ul className="grid w-full max-w-2xl gap-2 sm:grid-cols-2">
            {startingJobs.map((job) => (
              <li key={job.id}>
                <button
                  type="button"
                  onClick={() => {
                    setDraft(job.instruction);
                  }}
                  className="h-full w-full rounded-xl border border-border bg-card px-3.5 py-2.5 text-left transition-colors hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="block text-sm font-medium">{job.label}</span>
                  <span className="mt-0.5 line-clamp-2 block text-xs leading-4 text-muted-foreground">
                    {job.instruction}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <SlaveTranscript
          items={conversation.items}
          slave={slave}
          taskTitles={taskTitles}
          loading={conversation.loading}
          pendingReply={conversation.sending || conversation.pending !== null}
          pendingMessage={conversation.pending}
          onRetry={(item) => {
            if (!item.client_id) return;
            // Same client id: the server returns the saved message and only
            // generates the reply that is missing, so this cannot duplicate it.
            void conversation.send({
              clientId: item.client_id,
              text: item.text,
              missionId: item.mission_id,
              attachments: item.attachments,
              serverMessageId: item.id,
            });
          }}
        />
      )}

      <SlaveQuestions coworkerId={slave.id} activeWork={status.state === "working"} />

      {myRequests.length > 0 ? (
        <div className="max-h-[45%] overflow-y-auto border-t border-border/70 bg-amber-500/5 px-4 py-3 sm:px-6">
          <div className="mx-auto max-w-3xl">
            <MissionActionApprovalQueue
              actionRequests={myRequests}
              missions={workspace.missions}
              busyMissionId={workspace.busyMissionId}
              onReview={workspace.reviewAction}
            />
          </div>
        </div>
      ) : null}

      {openTasks.length > 0 ? (
        <div className="border-t border-border/70 px-4 py-2 sm:px-6">
          <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-1.5">
            <span className="text-xs text-muted-foreground">
              {openTasks.length === 1 ? "Working on" : `Working on ${openTasks.length} jobs`}
            </span>
            {openTasks.map((mission) => (
              <span
                key={mission.id}
                className="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-card py-0.5 pl-2.5 pr-1 text-xs"
              >
                <span className="truncate">{mission.title}</span>
                {mission.status === "paused" ? (
                  <span className="text-muted-foreground">(stopped)</span>
                ) : null}
                <button
                  type="button"
                  onClick={() => void removeTask(mission)}
                  disabled={removingId !== null}
                  aria-label={`Remove ${mission.title}`}
                  className="inline-flex size-5 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                >
                  <X className="size-3" aria-hidden />
                </button>
              </span>
            ))}
          </div>
        </div>
      ) : null}

      {slave.retired_at ? (
        <div role="status" className="border-t border-border/70 px-4 py-4 text-center text-sm text-muted-foreground sm:px-6">
          {slave.name} has been retired{slave.retirement_reason ? `: ${slave.retirement_reason}` : "."} Its history and lessons are kept; it takes no new work.
        </div>
      ) : (
      <SlaveComposer
        name={slave.name}
        draft={draft}
        onDraftChange={setDraft}
        options={options}
        onOptionsChange={setOptions}
        busy={replyInFlight}
        queued={queue.map((entry) => ({ id: entry.id, label: queuedLabel(entry) }))}
        onRemoveQueued={(id) => setQueue((current) => removeQueuedMessage(current, id))}
        onStop={stopReply}
        attachments={attachments}
        uploading={uploading}
        onAttach={(files) => void attach(files)}
        onRemoveAttachment={(id) =>
          setAttachments((current) => current.filter((file) => file.id !== id))
        }
        error={startError ?? conversation.error}
        onSubmit={submit}
      />
      )}
    </section>
  );
}
