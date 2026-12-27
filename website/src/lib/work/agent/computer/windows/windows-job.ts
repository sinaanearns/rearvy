import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS, type WorkLocalJob } from "@/lib/firebase/schema";
import { listPairedDevices, queueLocalWorkJob } from "@/lib/work/pairing";

/**
 * How every Rearvy agent (chat, Maria, workers, automations) uses the owner's Windows computer: the Windows virtual
 * machine runs on the owner's own PC inside the Rearvy desktop app, so work reaches it through the paired-PC job queue.
 * The desktop app picks the job up, works the machine by looking at its screen, and reports what it did.
 */

// A PC that has not polled for this long is treated as off (it polls about every 10 seconds).
const ONLINE_WINDOW_MS = 3 * 60_000;
const POLL_EVERY_MS = 2_500;
// Inside a chat request: past this the job keeps running and the agent says so instead of hanging.
export const WINDOWS_WAIT_MS = 90_000;
const MAX_INSTRUCTION_CHARS = 1_000;

export const WINDOWS_OFFLINE_MESSAGE =
  "Your Windows computer is not available. Open the Rearvy Windows app on your PC, open the Computer panel and turn Windows on.";

export type WindowsJobOutcome =
  | { status: "done"; say: string }
  | { status: "failed"; say: string }
  | { status: "running"; say: string; jobId: string }
  | { status: "offline"; say: string };

type Deps = {
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  waitMs?: number;
};

/** The owner's paired PC that polled recently, if any. */
export async function findOnlineDesktop(db: Firestore, userId: string, now = Date.now()) {
  const devices = await listPairedDevices(db, userId);
  return (
    devices.find(
      (device) =>
        device.status === "active" &&
        device.device_type === "desktop" &&
        device.last_seen_at &&
        now - Date.parse(device.last_seen_at) <= ONLINE_WINDOW_MS
    ) ?? null
  );
}

/** Has this job reached an end state? Reads one document. */
async function readJob(db: Firestore, jobId: string) {
  const snapshot = await db.collection(COLLECTIONS.WORK_LOCAL_JOBS).doc(jobId).get();
  return snapshot.exists ? (snapshot.data() as WorkLocalJob) : null;
}

export async function runOnWindowsComputer(
  db: Firestore,
  userId: string,
  instructionInput: string,
  deps: Deps = {}
): Promise<WindowsJobOutcome> {
  const instruction = instructionInput.trim().slice(0, MAX_INSTRUCTION_CHARS);
  if (!instruction) return { status: "failed", say: "Tell the computer what to do." };
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  const device = await findOnlineDesktop(db, userId, now());
  if (!device) return { status: "offline", say: WINDOWS_OFFLINE_MESSAGE };

  const job = await queueLocalWorkJob(db, {
    userId,
    deviceId: device.id,
    jobType: "windows_computer",
    payload: { instruction },
  });

  const deadline = now() + (deps.waitMs ?? WINDOWS_WAIT_MS);
  while (now() < deadline) {
    await sleep(POLL_EVERY_MS);
    const current = await readJob(db, job.id);
    if (!current) break;
    if (current.status === "completed") {
      const say = typeof current.result?.say === "string" ? current.result.say : "Done.";
      return current.result?.outcome === "stuck" || current.result?.outcome === "out_of_steps"
        ? { status: "failed", say }
        : { status: "done", say };
    }
    if (current.status === "failed" || current.status === "canceled") {
      return { status: "failed", say: current.error || "The Windows computer could not do that." };
    }
  }
  return {
    status: "running",
    jobId: job.id,
    say: "Still working on your Windows computer. The owner can watch it in the Computer panel; it will finish on its own.",
  };
}
