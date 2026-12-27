"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ChatContainer } from "@/components/chat/chat-container";
import { ChatRouteLoader } from "@/components/chat/chat-route-loader";
import { useAuth } from "@/components/auth-provider";
import {
  ChatNotAvailableError,
  type CachedChatMessage,
  bindChatCacheToUser,
  fetchChat,
  forgetChat,
  peekChat,
} from "@/lib/chat/chat-load-cache";
import {
  clearPendingChatRouteHandoff,
  getPendingChatRouteHandoff,
  mergeChatRouteMessages,
} from "@/lib/chat-route-handoff";
import { setChatActivityStatus } from "@/lib/chat/chat-activity-status";
import { createClientLogger } from "@/lib/client-diagnostics";

interface ChatPageProps {
  params: Promise<{ chatId: string }>;
}

interface ChatData {
  id: string;
  project_id?: string;
  title?: string;
}

type InitialMessage = CachedChatMessage;

const log = createClientLogger("ChatPage");

export default function ChatPage({ params }: ChatPageProps) {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const [chatId, setChatId] = useState<string>("");
  const [chat, setChat] = useState<ChatData | null>(null);
  const [initialMessages, setInitialMessages] = useState<InitialMessage[]>([]);
  const [isDataLoaded, setIsDataLoaded] = useState(false);

  useEffect(() => {
    params.then(({ chatId }) => {
      setChatId(chatId);
      if (chatId) {
        setChatActivityStatus(chatId, null);
      }
      // Try to load handoff messages immediately to avoid empty state
      const handoff = getPendingChatRouteHandoff(chatId);
      if (handoff && handoff.length > 0) {
        setInitialMessages(handoff);
      }
    });
  }, [params]);

  useEffect(() => {
    bindChatCacheToUser(user?.uid ?? null);
  }, [user?.uid]);

  useEffect(() => {
    if (!user || !chatId) return;
    let cancelled = false;

    // A chat opened or hovered before is shown at once; the server copy then
    // refreshes it quietly, so switching chats never waits on the network.
    const cached = peekChat(chatId);
    if (cached) {
      const handoff = getPendingChatRouteHandoff(chatId, cached.chat.project_id ?? null);
      setChat(cached.chat);
      setInitialMessages(mergeChatRouteMessages(cached.messages, handoff));
      setIsDataLoaded(true);
    } else {
      // Never show the previous chat's messages while a new one loads.
      setChat(null);
      setInitialMessages(getPendingChatRouteHandoff(chatId));
      setIsDataLoaded(false);
    }

    fetchChat(chatId)
      .then((fresh) => {
        if (cancelled) return;
        setChat(fresh.chat);
        const handoffMessages = getPendingChatRouteHandoff(chatId, fresh.chat.project_id ?? null);
        const merged = mergeChatRouteMessages(fresh.messages, handoffMessages);
        setInitialMessages((current) => {
          // Keep what is on screen when nothing changed, so a quiet refresh never disturbs the chat.
          const same =
            cached !== null &&
            current.length === merged.length &&
            current[current.length - 1]?.id === merged[merged.length - 1]?.id;
          return same ? current : merged;
        });
        setIsDataLoaded(true);
        clearPendingChatRouteHandoff(chatId, fresh.chat.project_id ?? null);
      })
      .catch((error) => {
        if (cancelled) return;
        if (error instanceof ChatNotAvailableError) {
          forgetChat(chatId);
          router.replace(`/chat/new?fresh=${Date.now()}`);
          return;
        }
        // The chat was already on screen from the cache: keep it rather than throwing the person out.
        if (cached) return;
        log.error("Error loading chat:", error);
        router.replace(`/chat/new?fresh=${Date.now()}`);
      });

    return () => {
      cancelled = true;
    };
  }, [user, chatId, router]);

  if (authLoading) {
    return (
      <ChatRouteLoader />
    );
  }

  if (!user) {
    return null;
  }

  // Ensure we only show the chat container when we have messages (from handoff)
  // or when we've confirmed the full data load from Firestore is complete.
  // This prevents the "Suggestions" screen from showing up for existing chats on refresh.
  if (chatId && (initialMessages.length > 0 || isDataLoaded)) {
    return (
      <ChatContainer
        key={chatId}
        chatId={chatId}
        projectId={chat?.project_id}
        initialMessages={initialMessages}
      />
    );
  }

  // If no handoff messages yet and data is still loading, show a subtle loader
  return (
    <ChatRouteLoader />
  );
}
