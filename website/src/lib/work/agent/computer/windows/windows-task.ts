import { parseWindowsStep, stepActions, type WindowsAction, type WindowsStep } from "./windows-actions";
import type { WindowsComputerBridge } from "./windows-bridge";

export const WINDOWS_TASK_MAX_STEPS = 25;

/**
 * How long the screen needs to react after a move before it is worth looking again. A fixed pause made every step slow;
 * a keystroke needs a blink, a launch or a page load needs a moment.
 */
export function settleMs(action: WindowsAction): number {
  switch (action.type) {
    case "move":
      return 100;
    case "type":
      return 150;
    case "wait":
      return 0;
    case "double_click":
      return 500;
    case "press": {
      const key = action.key.toLowerCase();
      if (key === "enter" || key === "return") return 1_200;
      if (key === "win") return 700;
      return 250;
    }
    default:
      return 350;
  }
}

export type WindowsTaskProgress = { step: number; say: string };

export type WindowsTaskResult = { outcome: "done" | "stuck" | "stopped" | "out_of_steps"; say: string; steps: number };

type Decide = (input: { instruction: string; screenshot: string; width: number; height: number; history: string[] }) => Promise<WindowsStep>;

// Match the entire request. A shortcut must never silently discard a second instruction.
function windowsShortcut(instruction: string) {
  const target = /^(?:please\s+)?(?:open|launch|show)\s+(?:the\s+)?(?:windows\s+)?(settings|file explorer|task manager)[.!]?$/i
    .exec(instruction.trim())?.[1]?.toLowerCase();
  switch (target) {
    case "settings": return { key: "win+i", label: "Windows Settings" };
    case "file explorer": return { key: "win+e", label: "File Explorer" };
    case "task manager": return { key: "ctrl+shift+esc", label: "Task Manager" };
    default: return null;
  }
}

/**
 * Works a task on the user's Windows computer: look at the screen, ask the AI for the next move, do it, repeat until
 * it says it is finished or stuck. Runs in the desktop app's window so the screen never leaves this PC except as the
 * one screenshot each step sends for the AI to read.
 */
export async function runWindowsTask(input: {
  bridge: WindowsComputerBridge;
  decide: Decide;
  instruction: string;
  signal?: AbortSignal;
  onProgress?: (progress: WindowsTaskProgress) => void;
  /** Called just before each action runs, so a screen can show where the pointer is going. */
  onAction?: (action: WindowsAction) => void;
  maxSteps?: number;
}): Promise<WindowsTaskResult> {
  const history: string[] = [];
  const maxSteps = input.maxSteps ?? WINDOWS_TASK_MAX_STEPS;
  const shortcut = windowsShortcut(input.instruction);
  for (let step = 1; step <= maxSteps; step += 1) {
    if (input.signal?.aborted) return { outcome: "stopped", say: "Stopped.", steps: step - 1 };
    let decision: WindowsStep;
    if (shortcut) {
      decision = {
        status: "continue",
        say: `Opening ${shortcut.label}…`,
        action: { type: "press", key: shortcut.key },
      };
    } else {
      const shot = await input.bridge.screenshot({ quality: 60 });
      decision = await input.decide({
        instruction: input.instruction,
        screenshot: shot.jpegBase64,
        width: shot.width,
        height: shot.height,
        history,
      });
    }
    if (decision.status === "done") return { outcome: "done", say: decision.say, steps: step - 1 };
    const actions = stepActions(decision);
    if (decision.status === "stuck" || actions.length === 0) return { outcome: "stuck", say: decision.say, steps: step - 1 };
    input.onProgress?.({ step, say: decision.say });
    for (const action of actions) {
      if (input.signal?.aborted) return { outcome: "stopped", say: "Stopped.", steps: step - 1 };
      input.onAction?.(action);
      const result = await input.bridge.act(action);
      if (!result.ok) return { outcome: "stuck", say: "Windows did not accept the action.", steps: step - 1 };
      // Let the screen react before the next move or the next look.
      const settle = settleMs(action);
      if (settle > 0) await new Promise((resolve) => setTimeout(resolve, settle));
    }
    if (shortcut) return { outcome: "done", say: `Sent the shortcut to open ${shortcut.label}.`, steps: step };
    history.push(`${decision.say} (${actions.map((action) => action.type).join(", ")})`);
  }
  return { outcome: "out_of_steps", say: "I ran out of steps before I could finish. Look at the screen, or ask for a smaller piece.", steps: maxSteps };
}

/** Asks the server for the next move. A thin wrapper so the loop above stays testable without a network. */
export function createServerDecider(authFetch: (url: string, init?: RequestInit) => Promise<Record<string, unknown>>): Decide {
  return async (payload) => {
    const response = await authFetch("/api/work/computer/windows-step", { method: "POST", body: JSON.stringify(payload) });
    return parseWindowsStep(JSON.stringify(response.step));
  };
}

// One person-sized machine: a task from the panel and one from chat, Maria or an automation must not drive it at once.
let queue: Promise<unknown> = Promise.resolve();

/** Runs `work` when every earlier Windows task has finished. */
export function withWindowsComputerLock<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work, work);
  queue = next.catch(() => undefined);
  return next;
}
