import { isScreenReadIntent } from "@/lib/screen-intent";
import { isPointingActionRequest } from "@/lib/voice/pointer-intent";
import { extractIncomingMessageImageSources, extractIncomingMessageText } from "@/lib/ai/message-parts";
import type { IncomingMessage } from "./types";

/** Attached pointer actions must retain tools, including when the request also asks for analysis. */
export function hasReadOnlyScreenIntent(userMessage: IncomingMessage | null, isDesktopApp: boolean): boolean {
  const text = extractIncomingMessageText(userMessage);
  const spoken = text.split(/\n\s*\n\[Screen context:/, 1)[0];
  // Approval continuations end in an assistant message. Keep context from the
  // originating user request rather than requiring that new frame to have an image.
  const hasDesktopImage = isDesktopApp && userMessage?.role === "user" &&
    extractIncomingMessageImageSources(userMessage).length > 0;
  return isScreenReadIntent(text) && !(hasDesktopImage && isPointingActionRequest(spoken));
}
