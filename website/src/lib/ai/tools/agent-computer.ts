import { tool } from "ai";
import { z } from "zod";

import {
  COMPUTER_DEFAULT_COMMAND_SECONDS,
  COMPUTER_MAX_COMMAND_CHARS,
  COMPUTER_MAX_COMMAND_SECONDS,
} from "@/lib/work/agent/computer/computer-config";
import {
  listAgentComputerFiles,
  readAgentComputerFile,
  runAgentComputerCommand,
  writeAgentComputerFile,
} from "@/lib/work/agent/computer/agent-computer";
import { getAgentComputerStatus } from "@/lib/work/agent/computer/computer-router";
import { runAgentDesktopStep } from "@/lib/work/agent/computer/desktop/agent-desktop";
import {
  DESKTOP_HEIGHT,
  DESKTOP_MAX_ACTIONS_PER_CALL,
  DESKTOP_MAX_TYPE_CHARS,
  DESKTOP_WIDTH,
} from "@/lib/work/agent/computer/desktop/desktop-driver";
import { ComputerPathError } from "@/lib/work/agent/computer/computer-paths";
import type { ToolContext } from "../types";

/**
 * The agent's own cloud computer: a small, isolated Linux machine that keeps
 * its files between calls. It holds none of the user's accounts and can reach
 * only package registries and source hosting, so running code on it is safe.
 * Every roster worker on the account shares it. Computer use follows the user's AI allowance: when it runs out, the
 * computer pauses until it resets. Failures are
 * thrown, not returned, so a mission records a failed action rather than a
 * success that did nothing.
 */

function wrapPathError<T>(work: () => Promise<T>) {
  return work().catch((error) => {
    if (error instanceof ComputerPathError) {
      throw new Error(error.message);
    }
    throw error;
  });
}

export function computerStatusTool(ctx: ToolContext) {
  return tool({
    description:
      "Check what computers the agent can use right now: its own cloud computer (available, or paused because the AI allowance is spent) and the user's PC running Rearvy Desktop (paired and online or not). Use it before choosing where to do work.",
    inputSchema: z.object({}),
    execute: async () => getAgentComputerStatus(ctx.adminDb, ctx.userId),
  });
}

export function computerRunTool(ctx: ToolContext) {
  return tool({
    description:
      "Run a shell command on the agent's own cloud computer (Linux with Node.js and Python). Use it to write and test code, run scripts, crunch data, or convert files. It is isolated: it cannot see the user's files or accounts, and it can only reach package registries and GitHub. Files persist between calls in the workspace. Commands stop after at most 60 seconds, and the time is counted against the user's monthly computer time.",
    inputSchema: z.object({
      command: z
        .string()
        .min(1)
        .max(COMPUTER_MAX_COMMAND_CHARS)
        .describe("A bash command line, for example `python3 script.py`."),
      timeoutSeconds: z
        .number()
        .int()
        .min(1)
        .max(COMPUTER_MAX_COMMAND_SECONDS)
        .default(COMPUTER_DEFAULT_COMMAND_SECONDS)
        .describe("How long the command may run before it is stopped."),
    }),
    execute: async ({ command, timeoutSeconds }) => ({
      where: "cloud" as const,
      ...(await runAgentComputerCommand(ctx.adminDb, ctx.userId, {
        command,
        timeoutSeconds,
      })),
    }),
  });
}

export function computerWriteFileTool(ctx: ToolContext) {
  return tool({
    description:
      "Save a text file on the agent's cloud computer. Use a relative path such as `src/app.py`; it is created inside the workspace.",
    inputSchema: z.object({
      path: z.string().min(1).max(500),
      content: z.string().max(2 * 1024 * 1024),
    }),
    execute: async ({ path, content }) =>
      wrapPathError(async () => ({
        where: "cloud" as const,
        ...(await writeAgentComputerFile(ctx.adminDb, ctx.userId, {
          path,
          content,
          })),
      })),
  });
}

export function computerReadFileTool(ctx: ToolContext) {
  return tool({
    description:
      "Read a text file from the agent's cloud computer workspace, for example a result a script wrote.",
    inputSchema: z.object({ path: z.string().min(1).max(500) }),
    execute: async ({ path }) =>
      wrapPathError(async () => ({
        where: "cloud" as const,
        ...(await readAgentComputerFile(ctx.adminDb, ctx.userId, {
          path,
          })),
      })),
  });
}

export function computerListFilesTool(ctx: ToolContext) {
  return tool({
    description:
      "List the files and folders in a directory of the agent's cloud computer workspace.",
    inputSchema: z.object({
      path: z.string().max(500).optional().describe("A directory; defaults to the workspace."),
    }),
    execute: async ({ path }) =>
      wrapPathError(async () => ({
        where: "cloud" as const,
        ...(await listAgentComputerFiles(ctx.adminDb, ctx.userId, {
          path,
          })),
      })),
  });
}

const pointSchema = z.tuple([z.number().int(), z.number().int()]);

const desktopActionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("click"),
    x: z.number().int(),
    y: z.number().int(),
    button: z.enum(["left", "right", "middle"]).optional(),
    double: z.boolean().optional(),
  }),
  z.object({ type: z.literal("move"), x: z.number().int(), y: z.number().int() }),
  z.object({ type: z.literal("drag"), from: pointSchema, to: pointSchema }),
  z.object({
    type: z.literal("scroll"),
    direction: z.enum(["up", "down"]),
    amount: z.number().int().min(1).max(20).optional(),
    x: z.number().int().optional(),
    y: z.number().int().optional(),
  }),
  z.object({ type: z.literal("type"), text: z.string().min(1).max(DESKTOP_MAX_TYPE_CHARS) }),
  z.object({
    type: z.literal("key"),
    keys: z.array(z.string().min(1).max(24)).min(1).max(4),
  }),
  z.object({ type: z.literal("wait"), ms: z.number().int().min(0).max(5_000) }),
  z.object({ type: z.literal("open"), target: z.string().min(1).max(2_000) }),
  z.object({ type: z.literal("launch"), app: z.string().min(1).max(64) }),
]);

/**
 * The agent's desktop: a cloud Linux machine with a screen, a browser and
 * office apps. The model sees a screenshot after every step and acts with the
 * mouse and keyboard. Like the shell computer it holds none of the user's
 * accounts, and it pauses with the user's AI allowance.
 */
export function computerDesktopTool(ctx: ToolContext) {
  return tool({
    description: `Use the agent's cloud desktop (a ${DESKTOP_WIDTH}x${DESKTOP_HEIGHT} Linux screen with a browser and office apps) like a person: click, type, press keys, scroll, drag, open a web address or file, or launch an app, then see a screenshot of the result. Send an empty actions list to just look at the screen. Coordinates are pixels from the latest screenshot. Batch a few actions per step and check the screenshot before continuing. It holds none of the user's logins; for the user's own apps and accounts, use their PC instead.`,
    inputSchema: z.object({
      actions: z
        .array(desktopActionSchema)
        .max(DESKTOP_MAX_ACTIONS_PER_CALL)
        .default([])
        .describe("Mouse and keyboard actions to run in order before the screenshot."),
    }),
    execute: async ({ actions }) => {
      const result = await runAgentDesktopStep(ctx.adminDb, ctx.userId, {
        actions,
      });
      return { where: "cloud-desktop" as const, ...result };
    },
    toModelOutput: ({ output }) => ({
      type: "content",
      value: [
        {
          type: "text",
          text: JSON.stringify({
            performed: output.performed,
            error: output.error,
            screen: `${output.width}x${output.height}`,
            secondsCharged: output.secondsCharged,
            secondsRemaining: output.secondsRemaining,
          }),
        },
        { type: "image-data", data: output.screenshot, mediaType: "image/png" },
      ],
    }),
  });
}
