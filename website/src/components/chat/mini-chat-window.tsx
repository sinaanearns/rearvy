"use client";

import { useChat } from "@ai-sdk/react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Maximize2, Send, Square, X } from "lucide-react";

import { MessageBubble } from "@/components/chat/message-bubble";
import { useAuth } from "@/components/auth-provider";
import { DEFAULT_CHAT_MODEL_TIER } from "@/lib/ai/models";
import {
  ChatNotAvailableError,
  bindChatCacheToUser,
  fetchChat,
  peekChat,
  type CachedChat,
} from "@/lib/chat/chat-load-cache";
import { getChatSessionKey, getOrCreateChatClientSession, type PersistentChatMessage } from "@/lib/chat/client-chat-sessions";
import { dedupeMessagesForDisplay, replyRequest } from "@/lib/chat/message-dedupe";
import { closeMiniChat, useMiniChat, type MiniChatTarget } from "@/lib/chat/mini-chat-store";
import { loadStoredChatPermissionMode } from "@/lib/chat/permissions";
import { getIdToken } from "@/lib/firebase/auth";

/**
 * A small chat that floats over whatever page you are on. It uses the same chat
 * session as the full page (same history, same streaming), so continuing here
 * and opening the full chat later show the same conversation.
 */
export function MiniChatWindow() {
  const target = useMiniChat();
  const { user } = useAuth();
  if (!target || !user) return null;
  return <MiniChat key={target.chatId} target={target} />;
}

function MiniChat({ target }: { target: MiniChatTarget }) {
  const router = useRouter();
  const { user } = useAuth();
  const [loaded, setLoaded] = useState<CachedChat | null>(() => peekChat(target.chatId));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bindChatCacheToUser(user?.uid ?? null);
    let cancelled = false;
    fetchChat(target.chatId)
      .then((fresh) => {
        if (!cancelled) setLoaded(fresh);
      })
      .catch((error) => {
        if (cancelled) return;
        setLoadError(error instanceof ChatNotAvailableError ? "This chat is no longer available." : "Could not load this chat.");
      });
    return () => {
      cancelled = true;
    };
  }, [target.chatId, user?.uid]);

  if (loadError && !loaded) {
    return (
      <Shell title={target.title} chatId={target.chatId} router={router}>
        <p className="p-4 text-sm text-destructive" role="alert">
          {loadError}
        </p>
      </Shell>
    );
  }
  if (!loaded) {
    return (
      <Shell title={target.title} chatId={target.chatId} router={router}>
        <div className="flex flex-1 items-center justify-center p-6 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" aria-label="Loading chat" />
        </div>
      </Shell>
    );
  }

  return (
    <Shell title={loaded.chat.title ?? target.title} chatId={target.chatId} router={router}>
      <MiniConversation chat={loaded} input={input} setInput={setInput} bottomRef={bottomRef} />
    </Shell>
  );
}

function MiniConversation({
  chat,
  input,
  setInput,
  bottomRef,
}: {
  chat: CachedChat;
  input: string;
  setInput: (value: string) => void;
  bottomRef: React.RefObject<HTMLDivElement | null>;
}) {
  const chatId = chat.chat.id;
  const projectId = chat.chat.project_id ?? null;

  const getHeaders = useCallback(async (): Promise<Record<string, string>> => {
    const token = await getIdToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  }, []);

  const session = useMemo(
    () =>
      getOrCreateChatClientSession({
        key: getChatSessionKey({ chatId, projectId }),
        chatId,
        projectId,
        aiModel: DEFAULT_CHAT_MODEL_TIER,
        chatPermissionMode: loadStoredChatPermissionMode(),
        thinkingMode: false,
        desktopPlatform: null,
        getHeaders,
        initialMessages: chat.messages as PersistentChatMessage[],
      }),
    [chat.messages, chatId, getHeaders, projectId]
  );

  const { messages, sendMessage, stop, status, error } = useChat<PersistentChatMessage>({ chat: session.chat });
  const display = useMemo(() => dedupeMessagesForDisplay(messages), [messages]);
  const busy = status === "submitted" || status === "streaming";
  const lastId = messages[messages.length - 1]?.id;

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [display.length, lastId, status, bottomRef]);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const text = input.trim();
    if (!text || busy) return;
    setInput("");
    void sendMessage({ text });
  }

  return (
    <>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3 text-sm">
        {display.map((message, index) => (
          <MessageBubble key={message.id} message={message} requestText={replyRequest(display, index)} chatId={chatId} isLoading={busy && message.id === lastId} isLatestMessage={message.id === lastId} />
        ))}
        {status === "submitted" && <MessageBubble key="pending" message={{ id: "pending", role: "assistant", parts: [] }} isLoading chatId={chatId} />}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            Something went wrong. Try again.
          </p>
        )}
        <div ref={bottomRef} />
      </div>
      <form onSubmit={submit} className="flex items-end gap-2 border-t border-border p-2">
        <textarea
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              submit(event);
            }
          }}
          rows={1}
          placeholder="Reply"
          aria-label="Reply in this chat"
          className="max-h-28 min-h-9 flex-1 resize-none rounded-[8px] border border-border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        {busy ? (
          <button type="button" onClick={() => void stop()} aria-label="Stop" className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border border-border hover:bg-muted">
            <Square className="h-4 w-4" />
          </button>
        ) : (
          <button type="submit" disabled={!input.trim()} aria-label="Send" className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-primary text-primary-foreground disabled:opacity-50">
            <Send className="h-4 w-4" />
          </button>
        )}
      </form>
    </>
  );
}

function Shell({
  title,
  chatId,
  router,
  children,
}: {
  title: string;
  chatId: string;
  router: ReturnType<typeof useRouter>;
  children: React.ReactNode;
}) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeMiniChat();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div
      role="dialog"
      aria-label={`Chat: ${title}`}
      className="fixed bottom-4 right-4 z-50 flex h-[min(32rem,calc(100dvh-2rem))] w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-[12px] border border-border bg-background text-foreground shadow-2xl"
    >
      <header className="flex items-center gap-1 border-b border-border px-3 py-2">
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{title}</h2>
        <button
          type="button"
          onClick={() => {
            closeMiniChat();
            router.push(`/chat/${encodeURIComponent(chatId)}`);
          }}
          aria-label="Open in full chat"
          title="Open in full chat"
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={closeMiniChat}
          aria-label="Close"
          title="Close"
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>
      </header>
      {children}
    </div>
  );
}
