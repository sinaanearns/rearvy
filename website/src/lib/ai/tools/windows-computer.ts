import { tool } from "ai";
import { z } from "zod";

import { runOnWindowsComputer } from "@/lib/work/agent/computer/windows/windows-job";
import type { ToolContext } from "../types";

/** Under the chat stream's 8 s chunk timeout, with room for a slow tick. */
const HEARTBEAT_MS = 3_000;

/**
 * The owner's Windows computer: a Windows 11 machine that runs on their own PC inside the Rearvy desktop app. One tool
 * serves every agent (chat, Maria, workers, automations). It looks at the screen and uses the mouse and keyboard, so it
 * can open and use any app or website. If the app is not running, the tool says so.
 */
export function windowsComputerTool(ctx: ToolContext) {
  return tool({
    description:
      "Do something on the owner's own Windows computer by looking at its screen and using the mouse and keyboard: open or install an app, browse any website, download a file, fill a form, use any program. Give one clear instruction, for example 'open Microsoft Edge and go to rearvy.com' or 'download and install Visual Studio Code'. It is always Windows, so never ask which operating system. It works for up to about a minute and then reports; the owner can watch it live in the Computer panel. If it says the Windows computer is not available, tell the owner to open the Rearvy Windows app and turn Windows on in the Computer panel.",
    inputSchema: z.object({
      instruction: z.string().min(2).max(1_000).describe("What to do on the Windows computer, in plain words."),
    }),
    // A generator, not a plain async function: the computer works for up to a minute, and the chat stream aborts
    // after a few seconds without a chunk. Each yield is a preliminary result that resets that timer; the last
    // yield is the real outcome.
    execute: async function* ({ instruction }) {
      const running = runOnWindowsComputer(ctx.adminDb, ctx.userId, instruction);
      let settled = false;
      void running.then(
        () => {
          settled = true;
        },
        () => {
          settled = true;
        }
      );
      while (!settled) {
        yield { status: "working", report: "The Windows computer is working on it." };
        await Promise.race([running.catch(() => undefined), new Promise((resolve) => setTimeout(resolve, HEARTBEAT_MS))]);
      }
      const outcome = await running;
      // Offline and failed are returned, not thrown: the agent explains them to the owner in its own words.
      yield { status: outcome.status, report: outcome.say };
    },
  });
}
