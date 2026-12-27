"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type { ChatAttachment } from "@/lib/chat/attachments";
import { startVisiblePolling, WORK_REFRESH_EVENT } from "@/lib/visible-polling";
import type { AgentTimelineItem } from "@/lib/work/agent/agent-conversation";
import { ApiError, authFetch, isRecord } from "./slave-api";

const POLL_MS = 20_000;

export type PendingMessage = {
  clientId: string;
  text: string;
  missionId: string | null;
  /** Answer in this reply like a normal assistant, without starting a task. */
  respondDirectly?: boolean;
  /** Only meaningful with respondDirectly: routine work without asking. */
  accessLevel?: "ask" | "full";
  /** Files already uploaded to the owner's agent folder. */
  attachments?: ChatAttachment[];
  serverMessageId?: string;
};

function readTimeline(payload: Record<string, unknown>): AgentTimelineItem[] {
  if (!Array.isArray(payload.items)) {
    throw new Error("The conversation returned an unexpected response.");
  }
  return payload.items.filter(
    (value): value is AgentTimelineItem =>
      isRecord(value) &&
      typeof value.id === "string" &&
      (value.role === "user" || value.role === "agent") &&
      (value.kind === "message" || value.kind === "work_update") &&
      typeof value.text === "string" &&
      typeof value.created_at === "string"
  );
}

/**
 * One worker's conversation: the saved messages and the recorded work updates
 * merged into a single timeline, kept fresh while the tab is visible.
 *
 * Sending is idempotent. A message carries a client id, so a retry after a lost
 * response (or a model that was briefly unavailable) cannot duplicate it, and a
 * reply that is still being written is shown as pending until it lands.
 */
export function useChannelConversation(coworkerId: string, activeWork = false) {
  const [items, setItems] = useState<AgentTimelineItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingMessage | null>(null);
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const activeRef = useRef(false);
  activeRef.current = activeWork || sending || pending !== null;

  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const payload = await authFetch(
          `/api/work/agent/conversation?coworkerId=${encodeURIComponent(coworkerId)}`,
          { signal }
        );
        if (signal?.aborted) return;
        const timeline = readTimeline(payload);
        setItems(timeline);
        setPending((current) =>
          current?.serverMessageId &&
          timeline.some((item) => item.reply_to === current.serverMessageId)
            ? null
            : current
        );
        setError(null);
        return { fingerprint: JSON.stringify(timeline), active: activeRef.current };
      } catch (loadError) {
        if (signal?.aborted) return;
        setError(
          loadError instanceof Error ? loadError.message : "Could not load the conversation."
        );
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [coworkerId]
  );

  useEffect(() => {
    setLoading(true);
    setItems([]);
    setPending(null);
  }, [coworkerId]);

  useEffect(() => {
    return startVisiblePolling({ intervalMs: POLL_MS, refreshEvent: WORK_REFRESH_EVENT, poll: refresh });
  }, [refresh, activeWork]);

  /** Sends a chat message. Resolves true when the message was accepted. */
  const send = useCallback(
    async (message: PendingMessage) => {
      if (sendingRef.current) return false;
      sendingRef.current = true;
      const controller = new AbortController();
      abortRef.current = controller;
      setSending(true);
      setPending(message);
      setError(null);
      try {
        const result = await authFetch("/api/work/agent/conversation", {
          method: "POST",
          signal: controller.signal,
          body: JSON.stringify({
            clientId: message.clientId,
            text: message.text,
            missionId: message.missionId,
            coworkerId,
            attachments: message.attachments?.length ? message.attachments : undefined,
            respondDirectly: message.respondDirectly === true ? true : undefined,
            ...(message.respondDirectly === true && message.accessLevel === "full"
              ? { accessLevel: "full", acknowledgeFullAccess: true }
              : {}),
          }),
        });
        if (
          result.pending === true &&
          isRecord(result.message) &&
          typeof result.message.id === "string"
        ) {
          setPending({ ...message, serverMessageId: result.message.id });
          await refresh();
        } else {
          // Reload first: the message stays on screen until the saved copy and
          // its reply are in the timeline, so it never blinks out.
          await refresh();
          setPending(null);
        }
        return true;
      } catch (sendError) {
        if (controller.signal.aborted || (sendError instanceof ApiError && sendError.code === "stopped")) {
          // The owner pressed Stop. The message stays saved (it offers "check again"); nothing is shown as an error.
          setPending(null);
          await refresh();
          return false;
        }
        // The message may have been saved before a model outage; retrying with
        // the same client id cannot create a duplicate.
        await refresh();
        setError(sendError instanceof Error ? sendError.message : "Could not send the message.");
        return false;
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        sendingRef.current = false;
        setSending(false);
      }
    },
    [coworkerId, refresh]
  );

  /** Stops the reply being written. The server cancels the model call and saves no reply. */
  const stop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  return { items, loading, error, setError, pending, sending, send, stop, refresh };
}
