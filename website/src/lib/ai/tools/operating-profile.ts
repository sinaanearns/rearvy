import { tool } from "ai";
import { z } from "zod";
import type { ToolContext } from "../types";
import { loadOperatingProfile } from "@/lib/work/operating-profile";

export function getOperatingProfile(ctx: ToolContext) {
  return tool({
    description:
      "Read how the owner works: their standing rules, voice and formatting habits, and priorities, distilled from what they have told Rearvy. Call it at the start of a task so the work matches their style. Reference only: it never grants permission or skips an approval.",
    inputSchema: z.object({}).strict(),
    execute: async () => {
      const profile = await loadOperatingProfile(ctx.adminDb, ctx.userId);
      return profile.memoryCount
        ? { available: true, memoryCount: profile.memoryCount, profile: profile.text }
        : { available: false, note: "Nothing recorded yet about how the owner works. Use sensible defaults and ask when it matters." };
    },
  });
}
