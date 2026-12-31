"use client";

import type { UIMessage } from "ai";
import { sanitizeAssistantText } from "@/lib/ai/sanitize";
import { cn } from "@/lib/utils";
import { UserRound, Copy, Check, Lightbulb, Brain, Plug, SmilePlus } from "lucide-react";
import { CHAT_REACTION_OPTIONS } from "@/lib/chat/chat-emotion";
import Image from "next/image";
import { Button } from "@/components/ui/button";
import { StaffingReply } from "./staffing";
import { resultId } from "@/lib/manpower/routing";
import { ChatReplyPdf } from "./chat-reply-pdf";
import { recordedVoiceUrl } from "@/lib/chat/voice-note";
import { ChatVoiceNote } from "./chat-voice-note";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { CardRouter } from "../data-cards/card-router";
import { NextStepCard } from "./next-step-card";
import { AssistantTracePanel } from "./assistant-trace-panel";
import { buildAssistantTimelineEntries } from "@/lib/chat/assistant-timeline";
import { ChatMarkdown } from "./chat-markdown";
import { WebSourcesStrip, type WebSourceItem } from "./web-sources-strip";
import { getBrowserConnectionCardDisplay } from "@/lib/chat/browser-connection-rendering";
import {
  connectorAttributionLabel,
  readConnectorAttribution,
} from "@/lib/chat/connector-attribution";
import { readServiceDisplay } from "@/lib/chat/service-tool-display";
import { isConnectorToolName } from "@/lib/rearvy-connectors/connector-tool-names";
import { ServiceToolEntries } from "@/components/services/service-tool-entries";
import { copyTextToClipboard } from "@/lib/clipboard";
import {
  getRenderableMessageFileKind,
  normalizeRenderableMessageAssetSrc,
} from "@/lib/chat/renderable-message-asset";
import { useState } from "react";
import { toast } from "sonner";

interface MessageBubbleProps {
  message: UIMessage;
  requestText?: string;
  isLoading?: boolean;
  /** Only questions in the newest message can still be answered. */
  isLatestMessage?: boolean;
  chatId?: string;
  browserCardMode?: "full" | "details";
  userReaction?: string | null;
  assistantReaction?: string | null;
  onReact?: (messageId: string, reaction: string | null) => void | Promise<void>;
  onToolOutput?: (params: {
    tool: string;
    toolCallId: string;
    output: unknown;
  }) => void | PromiseLike<void>;
  onToolApprovalResponse?: (params: {
    id: string;
    approved: boolean;
    reason?: string;
  }) => void | PromiseLike<void>;
}

const HIDDEN_TOOL_NAMES = new Set([
  "saveMemory",
  "runBrowserTask",
  "controlBrowserSession",
  "stopBrowserSession",
]);

const RICH_TOOL_CARD_NAMES = new Set([
  "getRevenue",
  "getRevenueBreakdown",
  "getOrders",
  "getOrderDetails",
  "getTopProducts",
  "getProductDetails",
  "getInventoryStatus",
  "comparePerformance",
  "getCustomerMetrics",
  "getInstagramAccountStats",
  "getTopInstagramPosts",
  "getInstagramPostPerformance",
  "getInstagramComments",
  "getProductReviews",
  "getReviewSummary",
  "prepareGmailMessage",
  "scheduleTask",
  "connectMcpServer",
  "generateMap",
  "generateDocument",
  "generatePresentation",
  "revisePresentation",
  "clipVideo",
  "getClipJobStatus",
  "listClipLibrary",
  "tradingOpinion",
  "getTradingOpinion",
  "getBestTradeOpportunity",
  "planWorkflow",
  "executeWorkflow",
  "runComputerTask",
  "executionRun",
  "scheduleMonitor",
  "scheduleMission",
  "scheduledTask",
]);

function isTextPart(part: UIMessage["parts"][number]): part is UIMessage["parts"][number] & {
  type: "text";
  text: string;
} {
  return part.type === "text" && typeof part.text === "string";
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  return value as Record<string, unknown>;
}

type ToolPart = UIMessage["parts"][number] & {
  type: string;
  toolCallId: string;
  toolName?: string;
  state: string;
  input?: unknown;
  output?: unknown;
  result?: unknown;
};

function isToolPart(part: UIMessage["parts"][number]): part is ToolPart {
  return part.type.startsWith("tool-") || part.type === "dynamic-tool";
}

function getToolPartPayload(part: {
  output?: unknown;
  result?: unknown;
}) {
  if (part.output !== undefined && part.output !== null) {
    return part.output;
  }

  if (part.result !== undefined && part.result !== null) {
    return part.result;
  }

  return null;
}

function resolveToolName(part: {
  type: string;
  toolName?: string;
}) {
  return part.toolName || part.type.replace("tool-", "");
}

function hasAssistantToolErrors(metadata: UIMessage["metadata"]) {
  const record = asRecord(metadata);
  if (!record) {
    return false;
  }

  const toolErrors = record.toolErrors;
  return Array.isArray(toolErrors) && toolErrors.length > 0;
}

function isWebToolName(toolName: string) {
  return (
    toolName === "searchWeb" ||
    toolName === "fetchWebPage" ||
    toolName === "readChannel"
  );
}

function hasRichToolCard(toolName: string) {
  // Third-party connector tools are named per connector, so they can never be
  // enumerated in RICH_TOOL_CARD_NAMES. They always render a branded card.
  return isConnectorToolName(toolName) || RICH_TOOL_CARD_NAMES.has(toolName);
}

function shouldRenderToolPart(
  part: UIMessage["parts"][number] & {
    type: string;
    toolCallId: string;
    toolName?: string;
    state: string;
    input?: unknown;
    output?: unknown;
    result?: unknown;
  }
) {
  const toolName = resolveToolName(part);
  const payload = getToolPartPayload(part);

  if (part.state === "approval-requested" || part.state === "approval-responded") return true;
  if (isWebToolName(toolName) || HIDDEN_TOOL_NAMES.has(toolName)) {
    return false;
  }

  if (
    toolName === "askUser" ||
    toolName === "requestBrowserConnection"
  ) {
    return true;
  }

  if (part.state === "running" || part.state === "partial" || part.state === "error") {
    return hasRichToolCard(toolName);
  }

  return payload !== null && hasRichToolCard(toolName);
}

function getSourceLabel(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function extractWebSources(parts: UIMessage["parts"] | undefined): {
  query: string | null;
  sources: WebSourceItem[];
} {
  const sourceMap = new Map<string, WebSourceItem>();
  let query: string | null = null;

  for (const part of parts ?? []) {
    if (!isToolPart(part)) {
      continue;
    }

    const toolName = resolveToolName(part);
    if (!isWebToolName(toolName)) {
      continue;
    }

    const payload = getToolPartPayload(part);
    const output = asRecord(payload);

    if (!output) {
      continue;
    }

    if (!query && typeof output.query === "string") {
      query = output.query;
    }

    if (toolName === "searchWeb" && Array.isArray(output.results)) {
      for (const item of output.results) {
        const result = asRecord(item);
        if (!result) {
          continue;
        }

        const url = typeof result.url === "string" ? result.url : null;
        if (!url || sourceMap.has(url)) {
          continue;
        }

        sourceMap.set(url, {
          title:
            typeof result.title === "string" && result.title.trim()
              ? result.title
              : url,
          url,
          source:
            typeof result.source === "string" && result.source.trim()
              ? result.source
              : getSourceLabel(url),
          snippet:
            typeof result.snippet === "string" && result.snippet.trim()
              ? result.snippet
              : undefined,
        });
      }
    }

    if (toolName === "readChannel" && output.ok === true) {
      // A channel read yields one document, a list of items, or both. Each
      // linked entry becomes a source so every claim stays traceable.
      const entries: unknown[] = [
        { title: output.title, url: output.url, snippet: output.message },
        ...(Array.isArray(output.items) ? output.items.slice(0, 8) : []),
      ];
      for (const entry of entries) {
        const record = asRecord(entry);
        const url = record && typeof record.url === "string" ? record.url : null;
        if (!record || !url || sourceMap.has(url)) {
          continue;
        }

        sourceMap.set(url, {
          title:
            typeof record.title === "string" && record.title.trim()
              ? record.title
              : url,
          url,
          source: getSourceLabel(url),
          snippet:
            typeof record.snippet === "string" && record.snippet.trim()
              ? record.snippet
              : undefined,
        });
      }
    }

    if (toolName === "fetchWebPage") {
      const url = typeof output.url === "string" ? output.url : null;
      if (!url || sourceMap.has(url)) {
        continue;
      }

      sourceMap.set(url, {
        title:
          typeof output.title === "string" && output.title.trim()
            ? output.title
            : url,
        url,
        source: getSourceLabel(url),
        snippet:
          typeof output.message === "string" && output.message.trim()
            ? output.message
            : undefined,
      });
    }
  }

  return {
    query,
    sources: [...sourceMap.values()],
  };
}

function deduplicateTexts(texts: string[]): string[] {
  if (texts.length <= 1) return texts;

  const result: string[] = [texts[0]];
  for (let i = 1; i < texts.length; i++) {
    const current = texts[i];
    const prev = result[result.length - 1];

    if (prev.includes(current)) {
      continue;
    }

    if (current.includes(prev)) {
      result[result.length - 1] = current;
      continue;
    }

    let overlapLen = 0;
    const maxOverlap = Math.min(prev.length, current.length);
    for (let len = maxOverlap; len >= 10; len--) {
      if (prev.endsWith(current.substring(0, len))) {
        overlapLen = len;
        break;
      }
    }

    if (overlapLen > 0) {
      result[result.length - 1] = prev + current.substring(overlapLen);
    } else {
      result.push(current);
    }
  }
  return result;
}

function extractReasoningAndContent(text: string): { reasoning: string | null; content: string } {
  const startTagRegex = /<(?:reasoning|thought|think|thinking)\b[^>]*>/i;
  const endTagRegex = /<\/(?:reasoning|thought|think|thinking)>/i;
  
  const startMatch = text.match(startTagRegex);
  if (!startMatch) {
    return { reasoning: null, content: text };
  }
  
  const startIndex = startMatch.index!;
  const startTagLength = startMatch[0].length;
  
  const endMatch = text.match(endTagRegex);
  if (endMatch) {
    const endIndex = endMatch.index!;
    const endTagLength = endMatch[0].length;
    
    const reasoning = text.slice(startIndex + startTagLength, endIndex).trim();
    const content = (text.slice(0, startIndex) + text.slice(endIndex + endTagLength)).trim();
    return { reasoning, content };
  } else {
    // Open-ended (still streaming)
    const reasoning = text.slice(startIndex + startTagLength).trim();
    const content = text.slice(0, startIndex).trim();
    return { reasoning, content };
  }
}

function isExecutionProgressNarration(text: string) {
  const normalized = text.trim().replace(/\s+/g, " ").toLowerCase();

  return (
    /\bnow i (?:have|need|will)\b/.test(normalized) ||
    /\blet me(?: now)?\b/.test(normalized) ||
    /\b(?:start|begin) (?:building|creating|generating)\b/.test(normalized) ||
    /\bcomprehensive understanding\b/.test(normalized)
  );
}

function isLegacyDesktopApprovalNarration(text: string) {
  const normalized = text.trim().replace(/\s+/g, " ");
  return (
    /^I prepared a desktop (?:operator )?workflow(?: for that request| to open .+| with app opening and screenshot evidence steps)?\. Approve it in the Desktop Workspace to run it\.$/.test(normalized) ||
    normalized === "I prepared a desktop screenshot workflow. It will run automatically in the Desktop Workspace."
  );
}

function getConciseExecutionAnalysis(texts: string[]) {
  const content = texts.join(" ").replace(/\s+/g, " ").toLowerCase();

  if (/\brecreation plan is ready\b/.test(content)) {
    return "Recreation plan ready.";
  }

  if (/\bplan is ready\b/.test(content)) {
    return "Plan ready.";
  }

  if (/\bscene detection\b/.test(content)) {
    return "Scene detection complete.";
  }

  if (/\b(?:analysis|understanding) (?:is|was) (?:complete|ready)\b|\bcomprehensive understanding\b/.test(content)) {
    return "Analysis complete.";
  }

  return null;
}

function CopyMessageButton({
  copied,
  onCopy,
  className,
  tooltipSide = "top",
}: {
  copied: boolean;
  onCopy: () => void | Promise<void>;
  className?: string;
  tooltipSide?: "top" | "right" | "bottom" | "left";
}) {
  const label = copied ? "Copied" : "Copy message";

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          onClick={onCopy}
          className={cn(
            "h-9 w-9 rounded-[8px] border border-border/60 bg-card/85 text-muted-foreground shadow-sm backdrop-blur-sm transition-colors hover:bg-card hover:text-foreground dark:border-white/10 dark:bg-white/[0.045] dark:hover:bg-white/[0.09]",
            className
          )}
        >
          {copied ? (
            <Check className="h-3.5 w-3.5 text-emerald-500" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent side={tooltipSide} sideOffset={6}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

const QUICK_REACTIONS = CHAT_REACTION_OPTIONS.filter((item) => item.quick);
const MORE_REACTIONS = CHAT_REACTION_OPTIONS.filter((item) => !item.quick);

function MessageReactionButton({
  activeReaction,
  onSelect,
  className,
  align = "left",
}: {
  activeReaction?: string | null;
  onSelect: (emoji: string | null) => void;
  className?: string;
  align?: "left" | "right";
}) {
  const [open, setOpen] = useState(false);
  const [showMore, setShowMore] = useState(false);

  return (
    <div className={cn("relative", className)}>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="React to message"
            aria-expanded={open}
            onClick={() => setOpen((prev) => !prev)}
            className="h-9 w-9 rounded-[8px] border border-border/60 bg-card/85 text-muted-foreground shadow-sm backdrop-blur-sm transition-colors hover:bg-card hover:text-foreground dark:border-white/10 dark:bg-white/[0.045] dark:hover:bg-white/[0.09]"
          >
            <SmilePlus className="h-3.5 w-3.5" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={6}>
          React
        </TooltipContent>
      </Tooltip>
      {open ? (
        <div
          role="dialog"
          aria-label="Choose reaction"
          className={cn(
            "absolute bottom-full z-30 mb-1.5 flex flex-col gap-1 rounded-[12px] border border-border/70 bg-popover p-1.5 shadow-lg backdrop-blur-md",
            align === "right" ? "right-0" : "left-0"
          )}
        >
          <div className="flex items-center gap-0.5">
            {QUICK_REACTIONS.map((item) => {
              const selected = activeReaction === item.emoji;
              return (
                <button
                  key={item.key}
                  type="button"
                  aria-label={item.label}
                  onClick={() => {
                    onSelect(selected ? null : item.emoji);
                    setOpen(false);
                  }}
                  className={cn(
                    "flex h-7 w-7 items-center justify-center rounded-full text-sm transition-transform hover:scale-110 hover:bg-accent",
                    selected && "bg-primary/15 ring-1 ring-primary/50"
                  )}
                >
                  {item.emoji}
                </button>
              );
            })}
            <button
              type="button"
              aria-label={showMore ? "Fewer reactions" : "More reactions"}
              onClick={() => setShowMore((prev) => !prev)}
              className="flex h-7 w-7 items-center justify-center rounded-full text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              {showMore ? "−" : "+"}
            </button>
          </div>
          {showMore ? (
            <div className="flex items-center gap-0.5 border-t border-border/40 pt-1">
              {MORE_REACTIONS.map((item) => {
                const selected = activeReaction === item.emoji;
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-label={item.label}
                    onClick={() => {
                      onSelect(selected ? null : item.emoji);
                      setOpen(false);
                    }}
                    className={cn(
                      "flex h-7 w-7 items-center justify-center rounded-full text-sm transition-transform hover:scale-110 hover:bg-accent",
                      selected && "bg-primary/15 ring-1 ring-primary/50"
                    )}
                  >
                    {item.emoji}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** The features a reply used that ran to completion, in order, for the "what next" suggestion. */
function finishedToolsOf(message: UIMessage) {
  return (message.parts ?? [])
    .filter((part): part is ToolPart => isToolPart(part) && (part as ToolPart).state === "output-available")
    .map((part) => ({ toolName: resolveToolName(part), output: getToolPartPayload(part) }));
}

export function MessageBubble({
  message,
  requestText = "",
  isLoading = false,
  isLatestMessage = true,
  chatId,
  browserCardMode = "full",
  userReaction = null,
  assistantReaction = null,
  onReact,
  onToolOutput,
  onToolApprovalResponse,
}: MessageBubbleProps) {
  const isUser = message.role === "user";
  const recorded = isUser ? recordedVoiceUrl(message.parts) : undefined;
  const voiceBubble = (isUser || !isLoading) && Boolean(recorded || (chatId && asRecord(message.metadata)?.voiceNote === true));
  const userTranscript = isUser ? message.parts.filter(p => p.type === "text").map(p => p.text).join("\n\n") : "";
  const [isCopied, setIsCopied] = useState(false);
  const [isReasoningOpen, setIsReasoningOpen] = useState(true);
  // Questions render after the reply text so they sit right above the chat
  // box, where the user answers them.
  const questionParts = isUser
    ? []
    : (message.parts ?? []).filter(
        (part): part is ToolPart =>
          isToolPart(part) && resolveToolName(part) === "askUser"
      );

  const lastWebToolIndex = isUser
    ? -1
    : (message.parts ?? []).reduce((lastIndex, part, index) => {
        if (!isToolPart(part)) {
          return lastIndex;
        }

        return isWebToolName(resolveToolName(part)) ? index : lastIndex;
      }, -1);
  const hasPostWebVisibleText = !isUser
    ? (message.parts ?? []).some(
        (part, index) =>
          index > lastWebToolIndex &&
          isTextPart(part) &&
          Boolean(sanitizeAssistantText(part.text))
      )
    : false;
  const hidePreWebText = lastWebToolIndex >= 0 && hasPostWebVisibleText;
  const visibleAssistantTextParts = isUser
    ? []
    : deduplicateTexts(
        (message.parts ?? [])
          .flatMap((part, index) => {
            if (!isTextPart(part)) {
              return [];
            }

            if (hidePreWebText && index <= lastWebToolIndex) {
              return [];
            }

            const sanitizedText = sanitizeAssistantText(part.text);
            return sanitizedText ? [sanitizedText] : [];
          })
      );
  const hasTaskTrace = !isUser && buildAssistantTimelineEntries(message.parts ?? []).length > 0;

  const nativeReasoning = isUser
    ? ""
    : (message.parts ?? [])
        .filter((part: any) => part.type === "reasoning")
        .map((part: any) => part.text || part.reasoning)
        .filter(Boolean)
        .join("\n")
        .trim();

  let extractedReasoning: string | null = null;
  const processedTextParts = isUser
    ? []
    : visibleAssistantTextParts.map(partText => {
        const { reasoning, content } = extractReasoningAndContent(partText);
        if (reasoning) {
          extractedReasoning = reasoning;
        }
        return content;
      }).filter((content) => {
        return Boolean(content) && !isLegacyDesktopApprovalNarration(content) &&
          (!hasTaskTrace || !isExecutionProgressNarration(content));
      });

  const finalReasoning = nativeReasoning || extractedReasoning;
  const visibleReasoning = hasTaskTrace ? null : finalReasoning;
  const historyReasoning = hasTaskTrace ? finalReasoning : null;
  const conciseExecutionAnalysis = hasTaskTrace
    ? getConciseExecutionAnalysis(visibleAssistantTextParts)
    : null;

  const webSources = isUser ? { query: null, sources: [] } : extractWebSources(message.parts);
  const hasAssistantErrors = !isUser && hasAssistantToolErrors(message.metadata);
  const pdfRequest = !isLoading && !hasAssistantErrors && requestText &&
    !message.parts?.some(part => isToolPart(part) && resolveToolName(part) === "generateDocument" && part.state === "output-available")
    ? requestText : "";
  const hasRenderableToolPart = isUser
    ? false
    : (message.parts ?? []).some((part) => {
        if (!isToolPart(part)) {
          return false;
        }
        return shouldRenderToolPart(part);
      });
  const hasRenderableAssistantContent =
    processedTextParts.length > 0 ||
    Boolean(visibleReasoning) ||
    webSources.sources.length > 0 ||
    hasRenderableToolPart ||
    hasAssistantErrors ||
    hasTaskTrace;
  const showTracePanel = !isUser;

  if (!isUser && !isLoading && !hasRenderableAssistantContent) {
    return null;
  }

  const handleCopy = async () => {
    try {
      const textToCopy = isUser
        ? message.parts
            ?.filter(isTextPart)
            .map((part) => part.text)
            .join("\n\n")
        : processedTextParts.join("\n\n");

      if (!textToCopy) return;

      await copyTextToClipboard(textToCopy);
      setIsCopied(true);
      toast.success("Copied to clipboard");
      setTimeout(() => setIsCopied(false), 2000);
    } catch {
      toast.error("Failed to copy");
    }
  };

  return (
    <div
      className={cn(
        "flex w-full min-w-0 items-start gap-3 overflow-x-clip overflow-y-visible px-1 sm:gap-4 sm:px-0",
        isUser ? "justify-end" : "justify-start"
      )}
    >
      <div
        className={cn(
          "flex min-w-0 flex-col gap-4",
          isUser
            ? "ml-auto max-w-[42rem] items-end"
            : "w-full max-w-[62rem] flex-1 items-start"
        )}
      >
        {showTracePanel || hasAssistantErrors ? (
          <AssistantTracePanel
            parts={message.parts ?? []}
            metadata={message.metadata}
            isLoading={isLoading}
            analysisMessage={conciseExecutionAnalysis}
            historyReasoning={historyReasoning}
          />
        ) : null}

        {!isUser && visibleReasoning ? (
          <div className="w-full max-w-[48rem] rounded-[8px] border border-border/50 bg-muted/20 shadow-sm sm:pl-1">
            <details open={isReasoningOpen} onToggle={(e) => setIsReasoningOpen(e.currentTarget.open)} className="group">
              <summary className="flex cursor-pointer select-none items-center justify-between px-4 py-3 text-xs font-semibold text-muted-foreground hover:text-foreground">
                <div className="flex items-center gap-2">
                  <Brain className="h-3.5 w-3.5 text-primary animate-pulse" />
                  <span>Thinking Process</span>
                </div>
                <div className="text-[10px] text-muted-foreground/60 group-open:hidden">Show details</div>
                <div className="text-[10px] text-muted-foreground/60 hidden group-open:block">Hide details</div>
              </summary>
              <div className="border-t border-border/40 px-4 py-3 text-xs leading-5 text-muted-foreground">
                <ChatMarkdown content={visibleReasoning} />
              </div>
            </details>
          </div>
        ) : null}

        {message.parts?.map((part, index) => {
          if (part.type === "text" && part.text) {
            if (!isUser || voiceBubble) return null;

            return (
              <div
                key={index}
                className="group flex max-w-full items-start justify-end gap-2"
              >
                {onReact ? (
                  <MessageReactionButton
                    activeReaction={userReaction}
                    onSelect={(emoji) => void onReact(message.id, emoji)}
                    className="mt-0.5 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
                    align="right"
                  />
                ) : null}
                <CopyMessageButton
                  copied={isCopied}
                  onCopy={handleCopy}
                  className="mt-0.5 shrink-0 opacity-70 group-hover:opacity-100"
                />
                <div className="relative w-fit max-w-full rounded-[8px] border border-border/70 bg-muted/70 px-4 py-3 text-[15px] leading-6 text-foreground shadow-sm dark:border-white/10 dark:bg-white/[0.075] dark:text-white dark:shadow-[0_14px_42px_rgba(0,0,0,0.28)]">
                  {assistantReaction ? (
                    <span
                      aria-label={`Assistant reacted ${assistantReaction}`}
                      title="Reaction"
                      className="absolute -bottom-2.5 -left-2.5 inline-flex h-6 min-w-6 items-center justify-center rounded-full border border-border/70 bg-card px-1 text-xs shadow-sm dark:border-white/15 dark:bg-zinc-900"
                    >
                      {assistantReaction}
                    </span>
                  ) : null}
                  {userReaction ? (
                    <button
                      type="button"
                      aria-label={`Remove your ${userReaction} reaction`}
                      onClick={() => onReact?.(message.id, null)}
                      className="absolute -top-2.5 -right-2 inline-flex h-6 min-w-6 items-center justify-center rounded-full border border-border/70 bg-card px-1 text-xs shadow-sm transition hover:scale-105 dark:border-white/15 dark:bg-zinc-900"
                    >
                      {userReaction}
                    </button>
                  ) : null}
                  <div className="whitespace-pre-wrap break-words">{part.text.replace(/^Manpower request #[a-f0-9-]{36}$/i, "Private workspace request")}</div>
                </div>
              </div>
            );
          }

          const partRecord = asRecord(part);

          if (partRecord?.type === "image") {
            const imgSrc = normalizeRenderableMessageAssetSrc(
              partRecord.image || partRecord.url || partRecord.data,
              "image"
            );
            if (!imgSrc) return null;

            return (
              <div key={index} className="relative max-w-sm overflow-hidden rounded-[8px] border bg-muted shadow-sm">
                <Image
                  src={imgSrc}
                  alt="Attachment"
                  className="h-auto w-full object-contain"
                  width={800}
                  height={600}
                  unoptimized
                />
              </div>
            );
          }

          if (part.type === "file") {
            if (recorded) return null;
            const mediaType = partRecord?.contentType || partRecord?.mediaType;
            const mediaKind = getRenderableMessageFileKind(mediaType);
            const fileSrc = mediaKind
              ? normalizeRenderableMessageAssetSrc(
                  partRecord?.data || partRecord?.url,
                  mediaKind
                )
              : null;

            if (mediaKind === "image" && fileSrc) {
              return (
                <div key={index} className="relative max-w-sm overflow-hidden rounded-[8px] border bg-muted shadow-sm">
                  <Image
                    src={fileSrc}
                    alt={
                      typeof partRecord?.filename === "string"
                        ? partRecord.filename
                        : "Uploaded image"
                    }
                    className="h-auto w-full object-contain"
                    width={800}
                    height={600}
                    unoptimized
                  />
                </div>
              );
            }

            if (mediaKind === "video" && fileSrc) {
              return (
                <div key={index} className="relative max-w-sm overflow-hidden rounded-[8px] border bg-black shadow-sm">
                  <video
                    src={fileSrc}
                    controls
                    className="h-auto w-full"
                  />
                </div>
              );
            }
            return (
              <div key={index} className="flex items-center gap-2 rounded-[8px] border bg-muted/50 p-3 text-sm">
                <div className="flex h-8 w-8 items-center justify-center rounded-[8px] bg-primary/10 text-primary">
                  <Check className="h-4 w-4" />
                </div>
                <span className="truncate max-w-[200px]">
                  {(typeof partRecord?.name === "string" && partRecord.name) ||
                    (typeof partRecord?.filename === "string" && partRecord.filename) ||
                    "Attachment"}
                </span>
              </div>
            );
          }

          if (isToolPart(part)) {
            const toolPart = part;
            const browserConnectionDisplay = getBrowserConnectionCardDisplay(
              message.parts ?? [],
              index
            );
            if (browserConnectionDisplay === "hidden") {
              return null;
            }

            if (!shouldRenderToolPart(toolPart)) {
              return null;
            }

            const toolName = resolveToolName(toolPart);
            if (toolName === "askUser") {
              return null;
            }
            const isTradingOpinion = toolName === "tradingOpinion" || toolName === "getTradingOpinion";
            const tradingOpinionHeader = isTradingOpinion ? (
              <div className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-muted-foreground">
                <Lightbulb className="h-3.5 w-3.5" />
                <span>Trading Opinion</span>
              </div>
            ) : null;

            // Anything reached through a third-party connector says so, so the
            // user can tell an external platform's action from a Rearvy one.
            // A service result says more: the app's logo, how the call was
            // paid for, what happened, and why that app was chosen.
            const toolPayload = getToolPartPayload(toolPart);
            const serviceDisplay = readServiceDisplay(toolPayload);
            const connectorAttribution = readConnectorAttribution(toolPayload);
            const connectorChip = serviceDisplay ? (
              <ServiceToolEntries block={serviceDisplay} />
            ) : connectorAttribution ? (
              <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <Plug className="h-3 w-3" />
                <span>{connectorAttributionLabel(connectorAttribution)}</span>
              </div>
            ) : null;

            return (
              <div key={toolPart.toolCallId} className="w-full">
                {connectorChip}
                {tradingOpinionHeader}
                <CardRouter
                  toolName={toolName}
                  state={toolPart.state}
                  toolCallId={toolPart.toolCallId}
                  input={toolPart.input}
                  output={getToolPartPayload(toolPart)}
                  approval={asRecord(toolPart)?.approval}
                  chatId={chatId}
                  browserCardMode={browserCardMode}
                  browserConnectionDisplay={browserConnectionDisplay}
                  onToolOutput={onToolOutput}
                  onToolApprovalResponse={onToolApprovalResponse}
                />
              </div>
            );
          }

          if (part.type === "step-start") {
            return null;
          }

          return null;
        })}

        {voiceBubble && (
          <ChatVoiceNote chatId={chatId ?? ""} messageId={message.id} recorded={recorded} isUser={isUser} requestText={pdfRequest} transcript={isUser ? userTranscript : processedTextParts.join("\n\n")} />
        )}

        {!isUser && !voiceBubble && processedTextParts.map((text, index) => (
          <div
            key={`assistant-text-${index}`}
            className="group relative w-full min-w-0 max-w-[48rem] text-foreground sm:pl-1"
          >
            <div className="py-1 pr-20 sm:pr-22">
              {resultId(text) ? <StaffingReply id={resultId(text)!} /> : <ChatMarkdown content={text} />}
              {!resultId(text) && index === processedTextParts.length - 1 && !isLoading && (
                <ChatReplyPdf requestText={pdfRequest} text={processedTextParts.join("\n\n")} />
              )}
            </div>
            {index === processedTextParts.length - 1 && userReaction ? (
              <button
                type="button"
                aria-label={`Remove your ${userReaction} reaction`}
                onClick={() => onReact?.(message.id, null)}
                className="mt-1 inline-flex h-6 items-center gap-1 rounded-full border border-border/70 bg-card px-2 text-xs shadow-sm transition hover:scale-105 dark:border-white/15 dark:bg-zinc-900"
              >
                <span>{userReaction}</span>
              </button>
            ) : null}
            <div className="absolute right-0 top-0 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
              {onReact && !isLoading ? (
                <MessageReactionButton
                  activeReaction={userReaction}
                  onSelect={(emoji) => void onReact(message.id, emoji)}
                  align="right"
                />
              ) : null}
              <CopyMessageButton
                copied={isCopied}
                onCopy={handleCopy}
                tooltipSide="left"
              />
            </div>
          </div>
        ))}
        
        {!isUser && processedTextParts.length === 0 && isLoading && !hasPostWebVisibleText && null}

        {!isUser && webSources.sources.length > 0 ? (
          <WebSourcesStrip
            query={webSources.query}
            sources={webSources.sources}
          />
        ) : null}

        {!isUser && isLatestMessage && !isLoading ? <NextStepCard finished={finishedToolsOf(message)} seed={message.id} /> : null}

        {questionParts.map((part) => (
          <div key={part.toolCallId} className="w-full">
            <CardRouter
              toolName="askUser"
              state={part.state}
              toolCallId={part.toolCallId}
              input={part.input}
              output={getToolPartPayload(part)}
              chatId={chatId}
              superseded={!isLatestMessage}
              onToolOutput={onToolOutput}
            />
          </div>
        ))}
      </div>

      {isUser && (
        <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] border border-border/70 bg-card/85 shadow-sm dark:border-white/10 dark:bg-white/[0.045]">
          <UserRound className="h-4 w-4 text-foreground/85" />
        </div>
      )}
    </div>
  );
}
