import { tool } from "ai";
import { z } from "zod";
import type { ToolContext } from "../types";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { createServerLogger } from "@/lib/server-logger";
import {
  ReminderError,
  cancelReminder as cancelStoredReminder,
  createReminder,
  listPendingReminders,
} from "@/lib/reminders/store";
import { formatReminderWhen, isValidTimeZone, resolveWallTime } from "@/lib/reminders/time";

const log = createServerLogger("ReminderTool");

async function loadUserTimeZone(ctx: ToolContext): Promise<string> {
  try {
    const snapshot = await ctx.adminDb.collection(COLLECTIONS.PROFILES).doc(ctx.userId).get();
    const zone = snapshot.exists ? (snapshot.data() as { timezone?: unknown } | undefined)?.timezone : null;
    return typeof zone === "string" && isValidTimeZone(zone) ? zone : "UTC";
  } catch (error) {
    log.warn("Could not read the user's timezone; using UTC.", error);
    return "UTC";
  }
}

const setReminderInput = z
  .object({
    text: z
      .string()
      .trim()
      .min(1)
      .max(300)
      .describe("What to remind the user about, written as a short task: \"Send Maya the deck\"."),
    inMinutes: z
      .number()
      .int()
      .min(1)
      .max(525_600)
      .optional()
      .describe("Relative time: remind the user this many minutes from now. Use for \"in 20 minutes\" or \"in 2 hours\" (120)."),
    localTime: z
      .string()
      .trim()
      .optional()
      .describe(
        "Wall-clock time in the user's own timezone as YYYY-MM-DDTHH:mm, for \"tomorrow at 9\" or \"Friday at 3pm\". Work out the date from getCurrentDate. Do not add a UTC offset; Rearvy applies the user's timezone."
      ),
    remindAt: z
      .string()
      .trim()
      .optional()
      .describe("An exact instant with an explicit offset or Z, only when the user gave one."),
  })
  .refine(
    (input) => [input.inMinutes, input.localTime, input.remindAt].filter((value) => value !== undefined).length === 1,
    { message: "Give exactly one of inMinutes, localTime or remindAt." }
  );

export function setReminder(ctx: ToolContext) {
  return tool({
    description:
      "Set a reminder. Maria brings it back on the user's desktop at the right time, so nothing sits in their head. Use for \"remind me to...\", \"don't let me forget...\", \"ping me at...\". It only notifies the user; it never contacts anyone else.",
    inputSchema: setReminderInput,
    execute: async ({ text, inMinutes, localTime, remindAt }) => {
      try {
        const timeZone = await loadUserTimeZone(ctx);
        let when: Date | null = null;
        if (inMinutes !== undefined) {
          when = new Date(Date.now() + inMinutes * 60_000);
        } else if (localTime !== undefined) {
          when = resolveWallTime(localTime, timeZone);
          if (!when) {
            return { ok: false as const, error: "That time was not in the form YYYY-MM-DDTHH:mm. Ask the user for the time again." };
          }
        } else if (remindAt !== undefined) {
          const hasOffset = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(remindAt);
          if (!hasOffset) {
            return { ok: false as const, error: "remindAt needs an offset or Z. Use localTime for a wall-clock time." };
          }
          when = new Date(remindAt);
        }
        if (!when) return { ok: false as const, error: "No reminder time was given." };

        const reminder = await createReminder(ctx.adminDb, ctx.userId, { text, remindAt: when });
        const label = formatReminderWhen(reminder.remindAt, timeZone);
        return {
          ok: true as const,
          reminder: { id: reminder.id, text: reminder.text, remindAt: reminder.remindAt },
          when: label,
          timeZone,
          message: `Reminder set for ${label}: ${reminder.text}`,
        };
      } catch (error) {
        if (error instanceof ReminderError) return { ok: false as const, error: error.message };
        log.error("Failed to set a reminder", error);
        return { ok: false as const, error: "The reminder could not be saved. Try again in a moment." };
      }
    },
  });
}

export function listReminders(ctx: ToolContext) {
  return tool({
    description: "List the user's open reminders, soonest first, with their ids.",
    inputSchema: z.object({ limit: z.number().int().min(1).max(50).optional().default(20) }),
    execute: async ({ limit }) => {
      try {
        const timeZone = await loadUserTimeZone(ctx);
        const reminders = await listPendingReminders(ctx.adminDb, ctx.userId, limit);
        return {
          ok: true as const,
          timeZone,
          reminders: reminders.map((reminder) => ({
            id: reminder.id,
            text: reminder.text,
            remindAt: reminder.remindAt,
            when: formatReminderWhen(reminder.remindAt, timeZone),
          })),
          message: reminders.length === 0 ? "There are no open reminders." : `There are ${reminders.length} open reminders.`,
        };
      } catch (error) {
        log.error("Failed to list reminders", error);
        return { ok: false as const, error: "Reminders could not be loaded." };
      }
    },
  });
}

export function cancelReminder(ctx: ToolContext) {
  return tool({
    description: "Cancel one open reminder by id (use listReminders to find it).",
    inputSchema: z.object({ id: z.string().trim().min(1).max(200) }),
    execute: async ({ id }) => {
      try {
        const reminder = await cancelStoredReminder(ctx.adminDb, ctx.userId, id);
        return { ok: true as const, message: `Cancelled the reminder: ${reminder.text}` };
      } catch (error) {
        if (error instanceof ReminderError) return { ok: false as const, error: error.message };
        log.error("Failed to cancel a reminder", error);
        return { ok: false as const, error: "The reminder could not be cancelled." };
      }
    },
  });
}

export function getReminderTools(ctx: ToolContext) {
  return {
    setReminder: setReminder(ctx),
    listReminders: listReminders(ctx),
    cancelReminder: cancelReminder(ctx),
  };
}
