import {
  inferFallbackReaction,
  ReactionTagStreamParser,
  resolveTurnReaction,
  stripLeadingReactionTag,
  type UserMoodAnalysis,
} from "@/lib/chat/chat-emotion";
import type { ModelFallbackStreamChunk } from "./stream-fallback";
import { isRecord } from "./types";

export function stripLeadingReactionTagFromParts(parts: unknown[] | null | undefined): unknown[] | null {
  if (!Array.isArray(parts)) return null;
  let strippedFirstText = false;
  return parts.flatMap((part) => {
    if (
      !strippedFirstText &&
      isRecord(part) &&
      part.type === "text" &&
      typeof part.text === "string"
    ) {
      strippedFirstText = true;
      const stripped = stripLeadingReactionTag(part.text);
      if (!stripped.text.trim()) {
        return [];
      }
      return [{ ...part, text: stripped.text }];
    }
    return [part];
  });
}

export function createReactionAwareUIMessageStream<TChunk extends ModelFallbackStreamChunk>(params: {
  stream: ReadableStream<TChunk>;
  userText: string;
  userMessageId?: string | null;
  moodAnalysis?: UserMoodAnalysis;
}): ReadableStream<TChunk> {
  const parser = new ReactionTagStreamParser();
  let emittedReaction = false;
  let activeTextId: string | null = null;
  let sawFirstTextBlock = false;
  let rawLeadingText = "";

  const emitReactionMetadata = (
    controller: TransformStreamDefaultController<TChunk>,
    reactionEmoji: string
  ) => {
    if (emittedReaction) return;
    emittedReaction = true;
    controller.enqueue({
      type: "message-metadata",
      messageMetadata: {
        ...(params.userMessageId ? { userMessageId: params.userMessageId } : {}),
        userMessageReaction: reactionEmoji,
      },
    } as unknown as TChunk);
  };

  const flushParserText = (
    controller: TransformStreamDefaultController<TChunk>,
    textId: string | null
  ) => {
    const flushed = parser.flush();
    if (parser.reaction && !emittedReaction) {
      emitReactionMetadata(controller, parser.reaction.emoji);
    }
    if (flushed && textId) {
      controller.enqueue({
        type: "text-delta",
        id: textId,
        delta: flushed,
      } as unknown as TChunk);
    }
  };

  return params.stream.pipeThrough(
    new TransformStream<TChunk, TChunk>({
      transform(chunk, controller) {
        if (chunk.type === "text-start" && typeof chunk.id === "string") {
          activeTextId = chunk.id;
          if (!sawFirstTextBlock) {
            sawFirstTextBlock = true;
          }
          controller.enqueue(chunk);
          return;
        }

        if (chunk.type === "text-delta" && typeof chunk.delta === "string") {
          rawLeadingText += chunk.delta;
          const cleanDelta = parser.push(chunk.delta);
          if (parser.reaction && !emittedReaction) {
            emitReactionMetadata(controller, parser.reaction.emoji);
          }
          if (cleanDelta.length > 0) {
            controller.enqueue({
              ...chunk,
              delta: cleanDelta,
            });
          }
          return;
        }

        if (chunk.type === "text-end") {
          flushParserText(
            controller,
            typeof chunk.id === "string" ? chunk.id : activeTextId
          );
          activeTextId = null;
          controller.enqueue(chunk);
          return;
        }

        if (chunk.type === "finish") {
          flushParserText(controller, activeTextId);
          const resolved = resolveTurnReaction({
            rawAssistantText: rawLeadingText,
            userText: params.userText,
            moodAnalysis: params.moodAnalysis,
            streamReaction: parser.reaction,
            streamHadTag: parser.hadTag,
            streamExplicitNone: parser.explicitNone,
          });
          const fallbackEmoji =
            resolved.userMessageReaction ??
            (!parser.hadTag && !parser.explicitNone
              ? inferFallbackReaction(params.userText, params.moodAnalysis)?.emoji ?? null
              : null);
          if (fallbackEmoji) {
            const existingMeta = isRecord(chunk.messageMetadata) ? chunk.messageMetadata : {};
            controller.enqueue({
              ...chunk,
              messageMetadata: {
                ...existingMeta,
                ...(params.userMessageId ? { userMessageId: params.userMessageId } : {}),
                userMessageReaction: fallbackEmoji,
              },
            });
            return;
          }
        }

        controller.enqueue(chunk);
      },
      flush(controller) {
        flushParserText(controller, activeTextId);
      },
    })
  );
}
