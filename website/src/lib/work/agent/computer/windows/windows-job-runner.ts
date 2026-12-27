import type { LocalJob, LocalJobOutcome } from "@/lib/work/local-job-worker";
import type { WindowsComputerBridge } from "./windows-bridge";
import { createServerDecider, runWindowsTask, withWindowsComputerLock } from "./windows-task";

const TURN_ON_WAIT_MS = 120_000;
const TURN_ON_POLL_MS = 3_000;

type Deps = {
  getBridge: () => WindowsComputerBridge | null;
  authFetch: (url: string, init?: RequestInit) => Promise<Record<string, unknown>>;
  sleep?: (ms: number) => Promise<void>;
  maxSteps?: number;
};

function failed(error: string): LocalJobOutcome {
  return { status: "failed", result: null, error };
}

/**
 * Runs the Windows-computer jobs that agents (chat, Maria, workers, automations) queue for this PC. It turns Windows on
 * when it is off, works the task by looking at the screen, and reports what happened. It never installs or downloads
 * anything by itself: a computer that was never set up fails with a plain reason.
 */
export function createWindowsJobRunner(deps: Deps) {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const decide = createServerDecider(deps.authFetch);

  async function ensureOn(bridge: WindowsComputerBridge): Promise<string | null> {
    let status = await bridge.status();
    if (status.state === "ready") return null;
    if (status.state === "not-installed") return "Windows is not set up yet. Open the Computer panel in the Rearvy Windows app to set it up.";
    if (status.state === "docker-missing") return "Docker Desktop is not installed. Open the Computer panel in the Rearvy Windows app to set up Windows.";
    if (status.state === "docker-stopped") {
      await bridge.startDocker();
    } else if (status.state === "stopped") {
      status = await bridge.start();
    }
    const deadline = Date.now() + TURN_ON_WAIT_MS;
    while (Date.now() < deadline) {
      await sleep(TURN_ON_POLL_MS);
      status = await bridge.status();
      if (status.state === "ready") return null;
      if (status.state === "stopped") status = await bridge.start();
    }
    return "Windows did not finish turning on. Try again in a minute.";
  }

  return async function runJob(job: LocalJob): Promise<LocalJobOutcome> {
    const instruction = typeof job.payload.instruction === "string" ? job.payload.instruction.trim() : "";
    if (!instruction) return failed("The job had no instruction.");
    const bridge = deps.getBridge();
    if (!bridge) return failed("The Windows computer needs the Rearvy Windows app.");
    return withWindowsComputerLock(async () => {
      try {
        const problem = await ensureOn(bridge);
        if (problem) return failed(problem);
        const result = await runWindowsTask({ bridge, decide, instruction, maxSteps: deps.maxSteps });
        return { status: "completed", result: { outcome: result.outcome, say: result.say, steps: result.steps }, error: null };
      } catch (error) {
        return failed(error instanceof Error ? error.message : "The Windows computer could not do that.");
      }
    });
  };
}
