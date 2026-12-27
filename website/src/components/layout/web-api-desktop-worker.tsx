"use client";

import { useEffect } from "react";

import { runWebApiDesktopLoop, type WebApiDesktopBridge } from "@/lib/api-anything/desktop-worker";
import { getCurrentUser, getIdToken } from "@/lib/firebase/auth";
import { isElectron } from "@/lib/utils/env";

/**
 * Lets Rearvy's hosted tools run web API work on this computer (a real
 * browser, teaching a site, signing in). Renders nothing.
 */
export function WebApiDesktopWorker() {
  useEffect(() => {
    const bridge =
      typeof window !== "undefined"
        ? (window as unknown as { electron?: { webApis?: WebApiDesktopBridge } }).electron?.webApis
        : undefined;
    if (!isElectron() || !bridge) return;

    const controller = new AbortController();
    void runWebApiDesktopLoop({
      bridge,
      signal: controller.signal,
      platform: navigator.platform || null,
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
