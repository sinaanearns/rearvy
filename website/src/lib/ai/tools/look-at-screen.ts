import "server-only";

import { tool } from "ai";
import { z } from "zod";
import type { ToolContext } from "../types";
import { SCREEN_REQUEST_TYPE } from "@/lib/voice/notch/screen-request";

/**
 * Lets the model decide that it needs to see the user's screen. The tool
 * captures nothing: it returns a marker, and the desktop dock (which holds the
 * screen-context permission) takes one screenshot and asks the same request
 * again with the picture attached. No keyword list and no extra model call.
 */
export function lookAtScreen(_ctx: ToolContext) {
  void _ctx;
  return tool({
    description:
      "Look at the user's screen. Call this whenever a good answer depends on what is on their display and you have no screenshot yet this turn: they mention the screen, a window, an app, a page, an error or something they are looking at; they say \"this\" or \"here\" about something visible; they ask where something is or how to do something in the software they are using; or they ask you to change something in another app. Never say you cannot see the screen: call this instead. Do not call it for general knowledge, chit-chat, or requests that already name everything needed. After calling it, reply with only a few words such as \"Let me look.\"; a fresh screenshot is attached and you are asked again.",
    inputSchema: z.object({
      reason: z.string().trim().max(160).optional().describe("Why the screen is needed, in a few words."),
    }),
    execute: async () => ({
      type: SCREEN_REQUEST_TYPE,
      message: "A screenshot of the user's screen is being attached. Wait for it, then answer using it.",
    }),
  });
}
