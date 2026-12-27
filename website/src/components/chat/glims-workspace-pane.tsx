"use client";

import {
  GlimsEmbeddedWorkspace,
  type GlimsTabId,
} from "@/components/apps/glims-embedded-workspace";
import { cn } from "@/lib/utils";

interface GlimsWorkspacePaneProps {
  isOpen: boolean;
  initialTab?: GlimsTabId;
  onClose: () => void;
  onShareToChat: (prompt: string) => void;
}

export function GlimsWorkspacePane({
  isOpen,
  initialTab = "",
  onClose,
  onShareToChat,
}: GlimsWorkspacePaneProps) {
  if (!isOpen) return null;

  return (
    <div
      className={cn(
        "relative flex flex-col border-l border-border/70 bg-background shadow-xl backdrop-blur-xl",
        "lg:static lg:h-full lg:w-[440px] lg:overflow-hidden xl:w-[490px]",
        "fixed inset-0 z-50 h-dvh overflow-hidden"
      )}
    >
      <GlimsEmbeddedWorkspace
        compact
        initialTab={initialTab}
        onClose={onClose}
        onShareToChat={onShareToChat}
        className="h-full rounded-none border-0 shadow-none"
        frameClassName="h-full"
      />
    </div>
  );
}
