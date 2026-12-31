"use client";

import Link from "next/link";
import { useSyncExternalStore, type ReactNode } from "react";
import { ChevronRight, Lock, Smartphone } from "lucide-react";

import {
  REARVY_WEB_APP_PATH,
  detectVisitorPlatform,
  getDownloadOffer,
  type DesktopInstaller,
  type VisitorPlatform,
} from "@/lib/utils/desktop-platform";
import {
  resolveMacDownloadUrl,
  resolveWindowsDownloadUrl,
} from "@/lib/utils/download-url";
import {
  skyOutlinePillClass as outlinePillClass,
  skySolidPillClass as solidPillClass,
} from "@/components/public/sky/styles";

const windowsInstallerUrl = resolveWindowsDownloadUrl();
const macInstallerUrl = resolveMacDownloadUrl();
const androidDownloadPath = "/download/android";

type NavigatorWithClientHints = Navigator & {
  userAgentData?: { platform?: string };
};

function subscribeToPlatform() {
  // The visitor's platform never changes during a page view.
  return () => {};
}

function readVisitorPlatform(): VisitorPlatform | null {
  const browserNavigator = window.navigator as NavigatorWithClientHints;

  return detectVisitorPlatform({
    userAgent: browserNavigator.userAgent,
    platform: browserNavigator.platform,
    userAgentDataPlatform: browserNavigator.userAgentData?.platform,
    maxTouchPoints: browserNavigator.maxTouchPoints,
  });
}

function readServerPlatform(): VisitorPlatform | null {
  return null;
}

/**
 * Returns the visitor's platform after hydration and `null` while rendering on
 * the server, so the statically rendered HTML never mismatches the client.
 */
function useVisitorPlatform() {
  return useSyncExternalStore(subscribeToPlatform, readVisitorPlatform, readServerPlatform);
}

function InstallerLink({ installer, children }: { installer: DesktopInstaller; children: ReactNode }) {
  return (
    <a
      href={installer.href}
      download
      className="font-medium text-current underline decoration-current/40 underline-offset-4 transition hover:decoration-current"
    >
      {children}
    </a>
  );
}

type PlatformDownloadButtonProps = {
  /**
   * `hero` is the large centered pill with a note linking the other installer.
   * `card` fills its container and never adds a second line, so buttons stay
   * aligned across a row of cards.
   */
  variant?: "hero" | "card";
  /** Whether a signed macOS release is published; see `isMacInstallerPublished`. */
  macAvailable: boolean;
  /** Include mobile options alongside the primary action in the download hero. */
  showMobileOptions?: boolean;
  className?: string;
};

function WindowsMark() {
  return (
    <svg viewBox="0 0 16 16" className="size-4 shrink-0" fill="currentColor" aria-hidden="true">
      <path d="M0 0h7.5v7.5H0zM8.5 0H16v7.5H8.5zM0 8.5h7.5V16H0zM8.5 8.5H16V16H8.5z" />
    </svg>
  );
}

function AppleMobileComingSoon() {
  return (
    <span className={`${outlinePillClass} min-h-11 cursor-default px-4 text-sm text-white/75`}>
      <Lock className="size-4" aria-hidden />
      iPhone and iPad · Coming soon
    </span>
  );
}

export function PlatformDownloadButton({
  variant = "hero",
  macAvailable,
  showMobileOptions = false,
  className,
}: PlatformDownloadButtonProps) {
  // Before hydration the Windows installer is rendered, which also keeps the
  // HTML useful without JavaScript.
  const platform = useVisitorPlatform() ?? "windows";
  const offer = getDownloadOffer(platform, {
    windows: windowsInstallerUrl,
    mac: macAvailable ? macInstallerUrl : null,
  });

  if (variant === "card") {
    if (offer.kind === "web") {
      // No desktop build for this device, but the visitor may be downloading
      // for another computer.
      return (
        <div
          className={[
            "grid w-full gap-2",
            offer.installers.length > 1 ? "grid-cols-2" : "grid-cols-1",
            className,
          ]
            .filter(Boolean)
            .join(" ")}
        >
          {offer.installers.map((installer) => (
            <a
              key={installer.platform}
              href={installer.href}
              download
              className={`${outlinePillClass} min-h-12 text-[15px]`}
            >
              {installer.label}
            </a>
          ))}
        </div>
      );
    }

    return (
      <a
        href={offer.primary.href}
        download
        data-platform={offer.primary.platform}
        className={[`${solidPillClass} min-h-12 w-full px-6 text-[15px]`, className].filter(Boolean).join(" ")}
      >
        {offer.primary.platform === "windows" && <WindowsMark />}
        Download for {offer.primary.label}
        <span className="sr-only">. Requires a Rearvy business account.</span>
      </a>
    );
  }

  const heroPillClass = `${solidPillClass} min-h-[52px] px-7 text-[17px]`;
  const androidIsPrimary = showMobileOptions && platform === "android";
  const androidDownload = showMobileOptions && (
    <a href={androidDownloadPath} className={heroPillClass}>
      <Smartphone className="size-4" aria-hidden />
      Download for Android
    </a>
  );

  if (offer.kind === "web") {
    const [windows, mac] = offer.installers;

    return (
      <div className={["flex flex-col items-center gap-3.5", className].filter(Boolean).join(" ")}>
        {androidIsPrimary && androidDownload}
        <Link href={REARVY_WEB_APP_PATH} className={androidIsPrimary ? `${outlinePillClass} min-h-11 px-4 text-sm` : heroPillClass}>
          Open Rearvy on the web
          <ChevronRight className="h-4 w-4" aria-hidden />
        </Link>
        <p className="text-sm text-white/85">
          The desktop app is available for{" "}
          <InstallerLink installer={windows}>Windows</InstallerLink>
          {mac ? (
            <>
              {" "}and <InstallerLink installer={mac}>macOS</InstallerLink>.
            </>
          ) : (
            ". macOS is coming soon."
          )}
        </p>
        {!androidIsPrimary && androidDownload}
        {showMobileOptions && <AppleMobileComingSoon />}
      </div>
    );
  }

  return (
    <div className={["flex flex-col items-center gap-3.5", className].filter(Boolean).join(" ")}>
      <div className="flex flex-wrap justify-center gap-3">
        <a href={offer.primary.href} download data-platform={offer.primary.platform} className={heroPillClass}>
          {offer.primary.platform === "windows" && <WindowsMark />}
          Download for {offer.primary.label}
        </a>
        {androidDownload}
      </div>
      {offer.alternate && (
        <p className="text-sm text-white/85">
          Also available for <InstallerLink installer={offer.alternate}>{offer.alternate.label}</InstallerLink>
        </p>
      )}
      {showMobileOptions && <AppleMobileComingSoon />}
    </div>
  );
}
