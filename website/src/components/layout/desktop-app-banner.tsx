"use client";

import { useEffect, useState } from "react";
import { Download, X } from "lucide-react";

import { skySolidPillClass } from "@/components/public/sky/styles";
import { detectVisitorPlatform } from "@/lib/utils/desktop-platform";
import { resolveWindowsDownloadUrl } from "@/lib/utils/download-url";
import { isElectron } from "@/lib/utils/env";

const DISMISS_KEY = "rearvy.desktop-banner.dismissed";
const BANNER_HEIGHT = "44px";
const windowsInstallerUrl = resolveWindowsDownloadUrl();

function readDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

function shouldOfferWindowsInstaller(): boolean {
  if (isElectron()) return false;
  const nav = window.navigator as Navigator & { userAgentData?: { platform?: string } };
  return (
    detectVisitorPlatform({
      userAgent: nav.userAgent,
      platform: nav.platform,
      userAgentDataPlatform: nav.userAgentData?.platform,
      maxTouchPoints: nav.maxTouchPoints,
    }) === "windows"
  );
}

/**
 * Sky-themed strip above the workspace that points web users at the Windows
 * desktop app. It never renders inside the desktop app, on other platforms, or
 * after dismissal, and publishes its height as `--promo-h` so the fixed sidebar
 * and full-height routes can sit below it.
 */
export function DesktopAppBanner() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    setVisible(shouldOfferWindowsInstaller() && !readDismissed());
  }, []);

  useEffect(() => {
    if (!visible) return;
    const root = document.documentElement;
    root.style.setProperty("--promo-h", BANNER_HEIGHT);
    return () => {
      root.style.removeProperty("--promo-h");
    };
  }, [visible]);

  if (!visible) return null;

  const dismiss = () => {
    try {
      window.localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // Dismissal then lasts only for this page view.
    }
    setVisible(false);
  };

  return (
    <div
      role="region"
      aria-label="Desktop app"
      style={{
        height: BANNER_HEIGHT,
        backgroundImage:
          "radial-gradient(40% 140% at 4% 0%, rgba(150,228,255,0.85), transparent 70%), radial-gradient(40% 140% at 96% 0%, rgba(214,202,255,0.8), transparent 70%), linear-gradient(90deg, #7ea0ec 0%, #8a7de8 100%)",
      }}
      className="fixed inset-x-0 top-0 z-40 flex items-center justify-center gap-3 px-10 text-white"
    >
      <p className="min-w-0 truncate text-[13px] font-medium sm:text-sm">
        Download the desktop app to let Maria listen, run workers on your computer, and get smarter answers.
      </p>
      <a
        href={windowsInstallerUrl}
        download
        className={`${skySolidPillClass} h-8 shrink-0 gap-1.5 px-3.5 text-[13px]`}
      >
        <Download className="h-3.5 w-3.5" aria-hidden />
        Download for Windows
      </a>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss desktop app banner"
        className="absolute right-3 grid h-7 w-7 place-items-center rounded-full text-white/80 transition hover:bg-white/20 hover:text-white"
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
    </div>
  );
}
