"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ExternalLink, MessageSquarePlus, RotateCw, X } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { clearNewChatClientSession } from "@/lib/chat/client-chat-sessions";
import {
  GLIMS_OPEN_REARVY_CHAT_MESSAGE,
  GLIMS_SHARE_TO_REARVY_MESSAGE,
  buildGlimsEmbedSrc,
  isTrustedGlimsEmbedOrigin,
  parseGlimsEcosystemMessage,
} from "@/lib/glims/ecosystem-events";
import { cn } from "@/lib/utils";
import { isElectron } from "@/lib/utils/env";

export type GlimsTabId = "" | "reels" | "explore" | "messages" | "ai" | "profile";

const GLIMS_SECTIONS: ReadonlyArray<{ id: GlimsTabId; label: string }> = [
  { id: "", label: "For You" },
  { id: "reels", label: "Reels" },
  { id: "explore", label: "Explore" },
  { id: "messages", label: "Chats" },
  { id: "ai", label: "Rearvy AI" },
  { id: "profile", label: "Profile" },
];

export function normalizeGlimsTab(raw?: string | null): GlimsTabId {
  if (
    raw === "reels" ||
    raw === "explore" ||
    raw === "messages" ||
    raw === "ai" ||
    raw === "profile"
  ) {
    return raw;
  }
  return "";
}

interface GlimsEmbeddedWorkspaceProps {
  initialTab?: GlimsTabId;
  compact?: boolean;
  className?: string;
  frameClassName?: string;
  onClose?: () => void;
  /** When docked beside Rearvy Chat, receives shared Reel/Post prompts directly. */
  onShareToChat?: (prompt: string) => void;
}

export function GlimsEmbeddedWorkspace({
  initialTab = "",
  compact = false,
  className,
  frameClassName,
  onClose,
  onShareToChat,
}: GlimsEmbeddedWorkspaceProps) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<GlimsTabId>(initialTab);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const iframeSrc = useMemo(() => {
    const src = buildGlimsEmbedSrc(activeTab, isElectron());
    return reloadNonce > 0 ? `${src}&r=${reloadNonce}` : src;
  }, [activeTab, reloadNonce]);

  const openRearvyChatWithPrompt = useCallback(
    (prompt?: string) => {
      if (onShareToChat) {
        onShareToChat(prompt || "Help me plan or analyze content from Glims.");
        return;
      }
      clearNewChatClientSession();
      const params = new URLSearchParams({ fresh: String(Date.now()) });
      if (prompt?.trim()) params.set("prompt", prompt.trim());
      router.push(`/chat/new?${params.toString()}`);
    },
    [onShareToChat, router]
  );

  useEffect(() => {
    function handleMessage(event: MessageEvent) {
      if (typeof window === "undefined") return;
      if (!isTrustedGlimsEmbedOrigin(event.origin, window.location.origin)) return;
      const parsed = parseGlimsEcosystemMessage(event.data);
      if (!parsed) return;

      if (parsed.type === GLIMS_OPEN_REARVY_CHAT_MESSAGE) {
        openRearvyChatWithPrompt(parsed.prompt);
        return;
      }

      if (parsed.type === GLIMS_SHARE_TO_REARVY_MESSAGE) {
        if (onShareToChat) {
          onShareToChat(parsed.prompt);
          toast.success("Shared from Glims into Rearvy Chat");
          return;
        }
        if (parsed.openChat) {
          openRearvyChatWithPrompt(parsed.prompt);
          return;
        }
        toast.success("Shared with Rearvy AI in Glims", {
          action: {
            label: "Open in Rearvy Chat",
            onClick: () => openRearvyChatWithPrompt(parsed.prompt),
          },
        });
      }
    }

    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [onShareToChat, openRearvyChatWithPrompt]);

  return (
    <div
      className={cn(
        "flex flex-col overflow-hidden rounded-2xl border border-border/70 bg-card/40 shadow-sm",
        className
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-background/85 px-3 py-2 backdrop-blur">
        <div className="flex min-w-0 items-center gap-2">
          <Image
            src="/brands/glims.svg"
            alt="Glims"
            width={24}
            height={24}
            className="h-6 w-6 shrink-0 rounded-md"
          />
          <span className="truncate text-sm font-semibold text-foreground">Glims</span>
          {!compact && (
            <Badge variant="outline" className="hidden text-[11px] sm:inline-flex">
              Rearvy Ecosystem
            </Badge>
          )}
        </div>

        <div className="flex items-center gap-1">
          {!onShareToChat && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 px-2.5 text-xs"
              onClick={() =>
                openRearvyChatWithPrompt(
                  "Help me brainstorm reels, captions, or creator outreach for Glims."
                )
              }
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Ask Rearvy</span>
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            title="Reload Glims"
            aria-label="Reload Glims"
            onClick={() => setReloadNonce((n) => n + 1)}
          >
            <RotateCw className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            title="Open Glims in full tab"
            aria-label="Open Glims in full tab"
            asChild
          >
            <Link href={activeTab && activeTab !== "ai" ? `/glims/${activeTab}` : "/glims"} target="_blank" rel="noopener noreferrer">
              <ExternalLink className="h-3.5 w-3.5" />
            </Link>
          </Button>
          {onClose && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              title="Close Glims pane"
              aria-label="Close Glims pane"
              onClick={onClose}
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </div>

      <div className="flex items-center gap-1 overflow-x-auto border-b border-border/60 bg-muted/25 px-2.5 py-1.5 no-scrollbar">
        {GLIMS_SECTIONS.map((section) => {
          const active = activeTab === section.id;
          return (
            <button
              key={section.id || "for-you"}
              type="button"
              onClick={() => setActiveTab(section.id)}
              className={cn(
                "shrink-0 rounded-full px-2.5 py-1 text-xs font-medium transition-colors",
                active
                  ? "bg-foreground text-background shadow-sm"
                  : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
              )}
            >
              {section.label}
            </button>
          );
        })}
      </div>

      <iframe
        key={`${activeTab}:${reloadNonce}`}
        src={iframeSrc}
        title="Glims inside Rearvy"
        allow="clipboard-read; clipboard-write; camera; microphone"
        className={cn("h-[76dvh] w-full flex-1 border-0 bg-[#0A0A0C]", frameClassName)}
      />
    </div>
  );
}
