"use client";

import { useState } from "react";
import { Loader2, Plug } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { SiteLogo } from "@/components/ui/site-logo";

type ApprovalResponseHandler = (params: {
  id: string;
  approved: boolean;
  reason?: string;
}) => void | PromiseLike<void>;

type Props = {
  state: string;
  input?: unknown;
  approval?: unknown;
  onToolApprovalResponse?: ApprovalResponseHandler;
};

const KNOWN_SITES: Record<string, string> = {
  composio: "https://composio.dev",
  zapier: "https://zapier.com",
  n8n: "https://n8n.io",
};

function readText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

/**
 * Asks the owner to add a public MCP server the assistant wants to use: the
 * server's name and what it does, with Not now / Install. Install approves the
 * connectMcpServer call, which then shows its own sign-in or connected card.
 */
export function McpInstallApprovalCard({ state, input, approval, onToolApprovalResponse }: Props) {
  const [busy, setBusy] = useState<"install" | "decline" | null>(null);
  const record = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const approvalRecord = (approval && typeof approval === "object" ? approval : {}) as Record<string, unknown>;
  const approvalId = readText(approvalRecord.id, 200);
  const approved = approvalRecord.approved;
  const responded = state === "approval-responded" && typeof approved === "boolean";

  const rawName = readText(record.name, 40);
  // The model sometimes omits the URL for a well-known server; still show its logo.
  const url = readText(record.url, 2048) || (KNOWN_SITES[rawName.toLowerCase()] ?? "");
  const name = rawName || hostOf(url) || "MCP server";
  const description = readText(record.description, 160) || hostOf(url);

  const respond = async (next: boolean) => {
    if (!approvalId || !onToolApprovalResponse || busy) return;
    setBusy(next ? "install" : "decline");
    try {
      await onToolApprovalResponse({ id: approvalId, approved: next });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not send your answer.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="w-full max-w-xl space-y-2">
      <div className="text-sm text-muted-foreground">Rearvy wants to use a connector</div>
      <div className="flex items-center gap-3 rounded-xl border border-border/70 bg-card px-4 py-3">
        {hostOf(url) ? (
          <SiteLogo site={url} name={name} className="size-10 rounded-xl text-base" />
        ) : (
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-foreground">
            <Plug className="size-5" aria-hidden />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold">{name}</div>
          <div className="truncate text-xs text-muted-foreground">{description}</div>
        </div>
        {responded ? (
          <span className="inline-flex shrink-0 items-center gap-2 text-sm text-muted-foreground">
            {approved ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
            {approved ? "Installing" : "Not installed"}
          </span>
        ) : (
          <div className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="rounded-lg"
              disabled={!approvalId || busy !== null}
              onClick={() => void respond(false)}
            >
              Not now
            </Button>
            <Button
              type="button"
              size="sm"
              className="rounded-lg"
              disabled={!approvalId || busy !== null}
              onClick={() => void respond(true)}
            >
              {busy === "install" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : "Install"}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
