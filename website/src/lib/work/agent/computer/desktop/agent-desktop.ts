import type { Firestore } from "firebase-admin/firestore";

import { redactSensitiveMemoryText } from "@/lib/sensitive-memory";
import { withMeteredMachine, type AgentComputerDeps } from "../agent-computer";
import { isAgentComputerEnabled } from "../computer-config";
import { rememberDesktopScreenshot } from "./desktop-frame-store";
import { enabledProviders } from "../providers/provider-registry";
import {
  DESKTOP_MAX_ACTIONS_PER_CALL,
  DesktopActionError,
  validateDesktopAction,
  type DesktopAction,
  type DesktopDriver,
  type DesktopSession,
  type DomOp,
  type DomPage,
} from "./desktop-driver";

export type AgentDesktopDeps = Omit<AgentComputerDeps, "driver"> & {
  /** A fixed desktop, bypassing provider selection (tests). */
  desktopDriver?: DesktopDriver;
};

export type AgentDesktopStepResult = {
  /** Actions that ran, in order. */
  performed: number;
  /** Why the run stopped early, if it did; later actions were skipped. */
  error: { index: number; message: string } | null;
  /** PNG of the screen after the actions, base64. */
  screenshot: string;
  width: number;
  height: number;
  secondsCharged: number;
  /** Always null: computer use follows the AI allowance, not a time limit. */
  secondsRemaining: number | null;
};

/** Seconds set aside per call: a little per action, plus the screenshot. */
export function desktopStepSeconds(actions: readonly DesktopAction[]) {
  const waitSeconds = actions.reduce(
    (total, action) => total + (action.type === "wait" ? Math.ceil(action.ms / 1000) : 0),
    0
  );
  return Math.min(60, 10 + actions.length * 2 + waitSeconds);
}

/**
 * One step on the agent's desktop: run up to a dozen mouse and keyboard
 * actions, then look at the screen. Every step is metered and the machine is
 * paused afterwards, keeping its windows for the next step.
 */
export async function runAgentDesktopStep(
  db: Firestore,
  userId: string,
  input: { actions: DesktopAction[] },
  deps: AgentDesktopDeps = {}
): Promise<AgentDesktopStepResult> {
  const actions = Array.isArray(input.actions) ? input.actions : [];
  if (actions.length > DESKTOP_MAX_ACTIONS_PER_CALL) {
    throw new RangeError(`Send at most ${DESKTOP_MAX_ACTIONS_PER_CALL} actions per step.`);
  }
  // Validate everything before a machine starts, so a typo costs nothing.
  actions.forEach((action, index) => {
    try {
      validateDesktopAction(action);
    } catch (error) {
      if (error instanceof DesktopActionError) {
        throw new RangeError(`Action ${index + 1}: ${error.message}`);
      }
      throw error;
    }
  });

  const { desktopDriver, ...meteringDeps } = deps;
  const result = await withMeteredMachine(
    db,
    userId,
    {
      commandSeconds: desktopStepSeconds(actions),
      capability: "desktop",
    },
    {
      injected: desktopDriver,
      fromProvider: (provider, env) => provider.createDesktopDriver?.(env) ?? null,
    },
    async ({ session }) => {
      let performed = 0;
      let error: AgentDesktopStepResult["error"] = null;
      for (const [index, action] of actions.entries()) {
        try {
          await session.act(action);
          performed += 1;
        } catch (cause) {
          error = {
            index,
            message: redactSensitiveMemoryText(
              String((cause as Error)?.message ?? cause).slice(0, 300)
            ),
          };
          break;
        }
      }
      const screenshot = await session.screenshot();
      return {
        performed,
        error,
        screenshot: screenshot.toString("base64"),
        width: session.width,
        height: session.height,
      };
    },
    meteringDeps
  );
  await rememberDesktopScreenshot(userId, {
    base64: result.value.screenshot,
    width: result.value.width,
    height: result.value.height,
  });
  return {
    ...result.value,
    secondsCharged: result.secondsCharged,
    secondsRemaining: result.secondsRemaining,
  };
}

/**
 * One page operation on the agent's desktop, by DOM (element numbers) instead of by pixel. Metered like any other
 * step. Only desktops that expose the browser's debugging port can do it.
 */
export async function runAgentDesktopDom(
  db: Firestore,
  userId: string,
  input: { op: DomOp },
  deps: AgentDesktopDeps = {}
): Promise<{ page: DomPage; secondsCharged: number }> {
  const { desktopDriver, ...meteringDeps } = deps;
  const result = await withMeteredMachine(
    db,
    userId,
    { commandSeconds: 15, capability: "desktop" },
    {
      injected: desktopDriver,
      fromProvider: (provider, env) => provider.createDesktopDriver?.(env) ?? null,
    },
    async ({ session }) => {
      if (!session.dom) throw new Error("Page control needs the Rearvy desktop host. This desktop only supports clicks and typing by screen position.");
      const page = await session.dom(input.op);
      const screenshot = await session.screenshot();
      return { page, screenshot: screenshot.toString("base64"), width: session.width, height: session.height };
    },
    meteringDeps
  );
  await rememberDesktopScreenshot(userId, {
    base64: result.value.screenshot,
    width: result.value.width,
    height: result.value.height,
  });
  return { page: result.value.page, secondsCharged: result.secondsCharged };
}

/**
 * One metered session for a whole piece of work (the computer AI's many page steps), instead of one reservation
 * per step. The session is the same desktop; the work callback may use it as often as it likes within the
 * reserved time.
 */
export async function withAgentDesktopSession<T>(
  db: Firestore,
  userId: string,
  options: { seconds: number },
  work: (session: DesktopSession) => Promise<T>,
  deps: AgentDesktopDeps = {}
): Promise<T> {
  const { desktopDriver, ...meteringDeps } = deps;
  const result = await withMeteredMachine(
    db,
    userId,
    { commandSeconds: options.seconds, capability: "desktop" },
    {
      injected: desktopDriver,
      fromProvider: (provider, env) => provider.createDesktopDriver?.(env) ?? null,
    },
    ({ session }) => work(session),
    meteringDeps
  );
  return result.value;
}

/** Offer the desktop to a model only when a step could actually run. */
export function isAgentDesktopAvailable(env: Record<string, string | undefined> = process.env) {
  // Rearvy hosts no computers for users: theirs is the Windows computer in the desktop app. A host is for operators who opt in.
  if (env.AGENT_HOSTED_COMPUTER !== "1") return false;
  if (!isAgentComputerEnabled(env)) return false;
  return enabledProviders("desktop", env).some((provider) => {
    const budget = provider.monthlyFreeSeconds(env);
    return budget === null || budget > 0;
  });
}
