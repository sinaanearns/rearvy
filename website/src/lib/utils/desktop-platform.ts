/**
 * Visitor platform detection for the public download surfaces.
 *
 * Detection runs in the browser only (see `PlatformDownloadButton`), so the
 * download page stays statically rendered. Every function here is pure so the
 * mapping from browser signals to the offered installer is unit tested.
 */

/** Signed-out visitors are sent through sign-in and returned to a new chat. */
export const REARVY_WEB_APP_PATH = "/chat/new";

export type VisitorPlatform =
  | "windows"
  | "mac"
  | "linux"
  | "chromeos"
  | "ios"
  | "android"
  | "unknown";

export type DesktopInstallerPlatform = "windows" | "mac";

export type PlatformSignals = {
  userAgent?: string | null;
  /** `navigator.platform` — deprecated but still the only hint in Safari and Firefox. */
  platform?: string | null;
  /** `navigator.userAgentData.platform` from User-Agent Client Hints (Chromium). */
  userAgentDataPlatform?: string | null;
  maxTouchPoints?: number | null;
};

export type DesktopInstaller = {
  platform: DesktopInstallerPlatform;
  label: string;
  href: string;
};

export type DownloadOffer =
  | {
      kind: "installer";
      primary: DesktopInstaller;
      /** `null` while the other platform has no published build. */
      alternate: DesktopInstaller | null;
    }
  | {
      /** No desktop build exists for this platform; lead with the web app. */
      kind: "web";
      installers: readonly DesktopInstaller[];
    };

const clientHintPlatforms: Record<string, VisitorPlatform> = {
  windows: "windows",
  macos: "mac",
  linux: "linux",
  "chrome os": "chromeos",
  "chromium os": "chromeos",
  android: "android",
  ios: "ios",
};

export function detectVisitorPlatform(signals: PlatformSignals): VisitorPlatform {
  const clientHint = signals.userAgentDataPlatform?.trim().toLowerCase();

  if (clientHint && clientHint in clientHintPlatforms) {
    return clientHintPlatforms[clientHint];
  }

  const userAgent = signals.userAgent?.toLowerCase() ?? "";
  const platform = signals.platform?.toLowerCase() ?? "";

  // Android user agents also contain "Linux", so mobile checks come first.
  if (userAgent.includes("android")) {
    return "android";
  }

  if (/iphone|ipad|ipod/.test(userAgent)) {
    return "ios";
  }

  if (userAgent.includes("macintosh") || userAgent.includes("mac os x") || platform.startsWith("mac")) {
    // iPadOS 13+ requests the desktop site with a Macintosh user agent; only
    // touch support tells it apart from a Mac.
    return (signals.maxTouchPoints ?? 0) > 1 ? "ios" : "mac";
  }

  if (userAgent.includes("windows") || platform.startsWith("win")) {
    return "windows";
  }

  if (userAgent.includes("cros")) {
    return "chromeos";
  }

  if (userAgent.includes("linux") || userAgent.includes("x11") || platform.startsWith("linux")) {
    return "linux";
  }

  return "unknown";
}

/**
 * Installer URLs for the published desktop builds. `mac` is `null` until a
 * signed macOS release exists, so no visitor is sent to a missing asset.
 */
export type DesktopInstallerUrls = {
  windows: string;
  mac: string | null;
};

export function getDownloadOffer(
  platform: VisitorPlatform,
  installerUrls: DesktopInstallerUrls
): DownloadOffer {
  const windows: DesktopInstaller = {
    platform: "windows",
    label: "Windows",
    href: installerUrls.windows,
  };
  const mac: DesktopInstaller | null = installerUrls.mac
    ? { platform: "mac", label: "macOS", href: installerUrls.mac }
    : null;
  const installers = mac ? [windows, mac] : [windows];

  switch (platform) {
    case "mac":
      // Without a macOS build, lead with the web app and still offer the
      // Windows installer for visitors downloading for another computer.
      return mac
        ? { kind: "installer", primary: mac, alternate: windows }
        : { kind: "web", installers };
    case "linux":
    case "chromeos":
    case "ios":
    case "android":
      return { kind: "web", installers };
    case "windows":
    case "unknown":
      // Windows is the most common desktop platform, so it is also the
      // default when the browser does not identify itself.
      return { kind: "installer", primary: windows, alternate: mac };
  }
}
