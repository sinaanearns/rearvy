"use client";

import { useEffect } from "react";

import { runLocalJobLoop, type LocalJobBridge } from "@/lib/work/local-job-worker";
import { authFetch } from "@/components/work/slaves/slave-api";
import { getWindowsComputerBridge } from "@/lib/work/agent/computer/windows/windows-bridge";
import { createWindowsJobRunner } from "@/lib/work/agent/computer/windows/windows-job-runner";
import { getCurrentUser, getIdToken } from "@/lib/firebase/auth";
import { isElectron } from "@/lib/utils/env";

/**
 * Pairs this PC with the signed-in account and runs the jobs Rearvy queues for
 * it (Work processes, mission commands and file reads). Renders nothing.
 */
export function LocalJobDesktopWorker() {
  useEffect(() => {
    const bridge =
      typeof window !== "undefined"
        ? (window as unknown as { electron?: { localJobs?: LocalJobBridge } }).electron?.localJobs
        : undefined;
    if (!isElectron() || !bridge) return;

    // Windows-computer jobs (from chat, Maria, workers and automations) run here, in the window; everything else runs in the main process.
    const runWindowsJob = createWindowsJobRunner({ getBridge: getWindowsComputerBridge, authFetch });
    const routed: LocalJobBridge = {
      identity: () => bridge.identity(),
      run: (job) => (job.job_type === "windows_computer" ? runWindowsJob(job) : bridge.run(job)),
    };

    const controller = new AbortController();
    void runLocalJobLoop({
      bridge: routed,
      signal: controller.signal,
      getAuth: async () => {
        const token = await getIdToken();
        const userId = getCurrentUser()?.uid;
        return token && userId ? { userId, token } : null;
      },
    });
    return () => controller.abort();
  }, []);

  return null;
}
