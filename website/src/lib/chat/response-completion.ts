import type { ChatOnFinishCallback, UIMessage } from "ai";

type ChatFinishEvent = Parameters<ChatOnFinishCallback<UIMessage>>[0];

/** Only a finished answer earns a cue, never a stopped or incomplete stream. */
export function shouldPlayChatCompletionSound(
  event: ChatFinishEvent,
  willContinueAutomatically: boolean
) {
  if (event.isAbort || event.isDisconnect || event.isError || willContinueAutomatically) {
    return false;
  }
  if (event.finishReason !== "stop" && event.finishReason !== "length") return false;
  if (event.message.role !== "assistant") return false;

  return event.message.parts.some(part =>
    (part.type === "text" && part.text.trim().length > 0) || part.type === "file"
  );
}
