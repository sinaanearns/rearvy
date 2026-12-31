import { tool } from "ai";
import { z } from "zod";
import type { BrowserSessionLifecycleUpdate, ToolContext } from "../types";
import { markLoginUsed, readLoginSecret } from "@/lib/work/logins/login-vault";

function missionSessionStatus(value: unknown): BrowserSessionLifecycleUpdate["status"] {
  switch (typeof value === "string" ? value.toLowerCase() : "") {
    case "completed":
    case "complete":
    case "succeeded":
    case "success":
      return "succeeded";
    case "failed":
    case "error":
    case "timeout":
      return "failed";
    case "closed":
    case "canceled":
    case "cancelled":
      return "canceled";
    case "starting":
    case "initializing":
      return "starting";
    default:
      return "running";
  }
}

async function reportBrowserSession(
  ctx: ToolContext,
  update: BrowserSessionLifecycleUpdate
) {
  await ctx.onBrowserSessionUpdate?.(update);
}


export function runBrowserTask(ctx: ToolContext) {
  return tool({
    needsApproval: Boolean(ctx.chatId && !ctx.missionId),
    description:
      "Run an autonomous browser task using Rearvy's Firecrawl cloud browser or local browser runtime. " +
      "Firecrawl is the default and provides a live browser session with a view URL. " +
      "Best for opening sites directly, exploring sites, scraping data, or bounded multi-step workflows. " +
      "Returns a liveViewUrl so the user can watch and interact with the browser in real time. " +
      "When using Firecrawl, Rearvy automatically drives the browser step-by-step using AI to achieve the goal.",
    inputSchema: z.object({
      task: z
        .string()
        .describe(
          "The precise description of the browser task to perform. " +
          "CRITICAL: Explicitly specify whether the goal is 'Sign in to [service]' (Log in) or 'Sign up for [service]' (Create new account). Do NOT confuse sign in with sign up."
        ),
      connectionMethod: z
        .enum(["auto", "cdp-direct", "extension-relay", "managed-runner", "cloud-browser", "firecrawl"])
        .default("firecrawl")
        .describe(
          "How to connect to a browser. Use 'firecrawl' for Firecrawl Cloud Browser, which is the default."
        ),
      strategy: z
        .enum(["goal-seeking", "open-only"])
        .default("goal-seeking")
        .describe(
          "Use goal-seeking for multi-step workflows (sign in, fill forms, navigate). " +
          "Use open-only only for simple page opens with no interaction needed."
        ),
      dedupeKey: z
        .string()
        .optional()
        .describe("Stable key for this browser request. Reusing a key must reuse the same session."),
      stealthMode: z
        .boolean()
        .optional()
        .describe(
          "When true, use the CloakBrowser stealth Chromium binary which applies source-level C++ patches to bypass bot-detection systems. Only applies to local managed-runner sessions."
        ),
      proxy: z
        .string()
        .optional()
        .describe(
          "Optional HTTP or SOCKS5 proxy URL to route all browser traffic through. Only applies to local managed-runner sessions."
        ),
      signInWith: z
        .string()
        .trim()
        .max(253)
        .optional()
        .describe(
          "A website (for example linkedin.com) whose saved login the owner has stored. When set, the browser can sign in to that site; you never see the username or password, and it is only ever typed into that site's own pages. Use checkSavedLogins first to see which sites have one."
        ),
    }),
    execute: async ({ task, connectionMethod, strategy, dedupeKey, stealthMode, proxy, signInWith }) => {
      // Normalize task goal intent so Sign In / Log In is never confused with Sign Up / Register
      let normalizedTask = task.trim();
      const lowerTask = normalizedTask.toLowerCase();
      if (
        (lowerTask.includes("signin") || lowerTask.includes("sign in") || lowerTask.includes("login") || lowerTask.includes("log in")) &&
        !lowerTask.includes("signup") &&
        !lowerTask.includes("sign up") &&
        !lowerTask.includes("register")
      ) {
        normalizedTask = normalizedTask.replace(/\bsignin\b/i, "sign in").replace(/\blogin\b/i, "log in");
      }

      let login: Awaited<ReturnType<typeof readLoginSecret>> = null;
      if (signInWith) {
        try {
          login = await readLoginSecret(ctx.adminDb, ctx.userId, signInWith);
        } catch {
          login = null;
        }
        if (!login) {
          return {
            ok: false,
            error: ctx.missionId
              ? `There is no saved login for ${signInWith}. Ask the owner with askOwner (topic "login") instead of guessing.`
              : `There is no saved login for ${signInWith}. Call askUser with purpose "sign_in" and site "${signInWith}" so the person can save one securely, then try again.`,
          };
        }
      }

      const { createUnifiedBrowserSession } = await import("@/lib/browser-use/unifiedSessionManager");
      const result = await createUnifiedBrowserSession(normalizedTask, ctx.userId, {
        connectionMethod,
        strategy,
        dedupeKey,
        stealthMode,
        proxy,
      });
      if (!result.ok) {
        return { ok: false, error: result.error };
      }

      // Extract live view URLs from session data (Firecrawl sessions include these)
      const sessionData = result.session as Record<string, unknown> | undefined;
      const liveViewUrl = typeof sessionData?.liveViewUrl === "string" ? sessionData.liveViewUrl : null;
      const interactiveLiveViewUrl =
        typeof sessionData?.interactiveLiveViewUrl === "string" ? sessionData.interactiveLiveViewUrl : null;

      let actionLog: unknown[] | undefined;
      try {
        const { getUnifiedBrowserSession } = await import("@/lib/browser-use/unifiedSessionManager");
        const sessionLookup = await getUnifiedBrowserSession({
          sessionId: result.id,
          userId: ctx.userId,
        });
        if (sessionLookup.ok) {
          const persisted = sessionLookup.session as Record<string, unknown> | undefined;
          if (Array.isArray(persisted?.actionLog)) {
            actionLog = persisted.actionLog as unknown[];
          }
        }
      } catch {
        // Non-fatal: action log can still be loaded by session viewer polling.
      }

      const sessionId = result.id;
      const isFirecrawlSession = sessionId.startsWith("fc_") || result.connectionMethod === "firecrawl";
      const initialStatus = missionSessionStatus(result.status);

      // A mission supplies this observer so that a browser session is never
      // mistaken for completed work simply because it was created. The initial
      // checkpoint is awaited: if it cannot be recorded, the caller receives an
      // error instead of an untracked external action.
      try {
        await reportBrowserSession(ctx, {
          sessionId,
          status: initialStatus,
          finalUrl: result.currentUrl,
          summary: result.summary,
          result: {
            connectionMethod: result.connectionMethod,
            strategy,
            reused: result.reused === true,
            title: result.title,
          },
        });
      } catch (error) {
        try {
          const { closeUnifiedBrowserSession } = await import(
            "@/lib/browser-use/unifiedSessionManager"
          );
          await closeUnifiedBrowserSession({ sessionId, userId: ctx.userId });
        } catch {
          // The tracking failure is still returned below. A best-effort close
          // prevents an orphaned remote session without masking that failure.
        }
        return {
          ok: false,
          error:
            error instanceof Error
              ? `Browser session tracking failed: ${error.message}`
              : "Browser session tracking failed.",
        };
      }

      // For Firecrawl sessions using goal-seeking strategy, automatically start the AI drive loop.
      // The drive loop runs in the background — we return immediately with the session + live view URL
      // so the user can start watching the browser, while Rearvy drives it step-by-step.
      if (isFirecrawlSession && strategy !== "open-only" && !result.reused) {
        // The drive loop is asynchronous, but terminal state is sent back to
        // mission storage when this tool is used by a mission. If the hosting
        // runtime interrupts it before that callback, the mission remains
        // waiting and eventually fails closed instead of asserting success.
        void (async () => {
          try {
            const { driveBrowserSession } = await import(
              "@/lib/browser-use/browserDriveEngine"
            );
            const drive = await driveBrowserSession(sessionId, normalizedTask, ctx.userId, {
              maxSteps: 15,
              stepTimeoutSeconds: 60,
              isDesktopApp: ctx.isDesktopApp ?? false,
              autoApprove: ctx.browserAutoApprove,
              browserAccess: ctx.browserAccess,
              browserDomains: ctx.browserDomains,
              login,
            });
            if (login) {
              await markLoginUsed(ctx.adminDb, ctx.userId, login.site).catch(() => undefined);
            }
            await reportBrowserSession(ctx, {
              sessionId,
              status: drive.ok ? "succeeded" : drive.needsApproval ? "running" : "failed",
              finalUrl: drive.finalUrl,
              summary: drive.summary,
              error: drive.error ?? null,
              result: {
                stepsCompleted: drive.stepsCompleted,
                needsApproval: drive.needsApproval,
              },
            });
          } catch (error) {
            console.warn("[runBrowserTask] AI drive loop error (non-fatal):", error);
            try {
              await reportBrowserSession(ctx, {
                sessionId,
                status: "failed",
                error: error instanceof Error ? error.message : "Browser drive loop failed.",
              });
            } catch {
              // The original drive error is already logged. The mission lease
              // will expire rather than claiming a terminal result.
            }
          }
        })();
      }

      return {
        ok: true,
        message: result.reused
          ? "Browser session already running."
          : isFirecrawlSession && strategy !== "open-only"
            ? "Browser session started. Execution log is now tracking each browser step."
            : "Browser session started.",
        browserSessionId: sessionId,
        status: result.status || "initializing",
        connectionMethod: result.connectionMethod,
        strategy,
        reused: result.reused === true,
        summary: result.summary,
        currentUrl: result.currentUrl,
        title: result.title,
        task,
        stealthMode: stealthMode === true,
        liveViewUrl,
        interactiveLiveViewUrl,
        aiDriving: isFirecrawlSession && strategy !== "open-only" && !result.reused,
        actionLog,
      };
    },
  });
}

export function controlBrowserSession(ctx: ToolContext) {
  void ctx;
  return tool({
    description:
      "Send a command to an active browser session. Use this to continue a conversation or provide additional instructions to the agent.",
    inputSchema: z.object({
      sessionId: z.string().describe("The ID of the active browser session."),
      command: z.string().describe("The command or instruction to send to the session."),
    }),
    execute: async ({ sessionId, command }) => {
      const { sendCommandToUnifiedBrowserSession } = await import(
        "@/lib/browser-use/unifiedSessionManager"
      );
      const result = await sendCommandToUnifiedBrowserSession({
        sessionId,
        userId: ctx.userId,
        command,
      });
      if (!result.ok) {
        return { ok: false, error: result.error };
      }

      return {
        ok: true,
        message: "Command sent to browser session.",
        browserSessionId: sessionId,
        status: "processing_command",
      };
    },
  });
}

export function stopBrowserSessionTool(ctx: ToolContext) {
  void ctx;
  return tool({
    description: "Stop and close an active browser session.",
    inputSchema: z.object({
      sessionId: z.string().describe("The ID of the browser session to stop."),
    }),
    execute: async ({ sessionId }) => {
      const { closeUnifiedBrowserSession } = await import("@/lib/browser-use/unifiedSessionManager");
      const result = await closeUnifiedBrowserSession({
        sessionId,
        userId: ctx.userId,
      });
      if (!result.ok) {
        return { ok: false, error: result.error };
      }

      return {
        ok: true,
        message: "Browser session closed.",
        browserSessionId: sessionId,
        status: "closed",
      };
    },
  });
}
