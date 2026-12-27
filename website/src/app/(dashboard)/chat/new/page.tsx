"use client";

import StoredChat from "../[chatId]/page";
import { Suspense, useMemo } from "react";
import { useSearchParams, usePathname } from "next/navigation";
import { ChatContainer } from "@/components/chat/chat-container";
import { ChatRouteLoader } from "@/components/chat/chat-route-loader";
import { useAuth } from "@/components/auth-provider";

function NewChatContent() {
  const { user, loading } = useAuth();
  const searchParams = useSearchParams();
  const pathId = usePathname()?.match(/^\/chat\/([\w-]+)$/)?.[1];
  const storedId = process.env.NEXT_PUBLIC_REARVY_EDGE_CHAT === "1" && pathId !== "new" ? pathId : null;
  const params = useMemo(() => Promise.resolve({ chatId: storedId ?? "" }), [storedId]);
  const freshKey = searchParams.get("fresh") || "default";

  if (loading) {
    return (
      <ChatRouteLoader
        title="Preparing a fresh conversation"
        detail="Setting up the assistant, workspace context, and connected tools."
      />
    );
  }

  if (!user) {
    return null;
  }

  if (storedId) return <StoredChat key={storedId} params={params} />;

  return (
    <ChatContainer
      key={`new:${freshKey}`}
      initialPrompt={searchParams.get("prompt") ?? undefined}
    />
  );
}

export default function NewChatPage() {
  return (
    <Suspense
      fallback={
        <ChatRouteLoader
          title="Preparing a fresh conversation"
          detail="Setting up the assistant, workspace context, and connected tools."
        />
      }
    >
      <NewChatContent />
    </Suspense>
  );
}
