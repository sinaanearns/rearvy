/**
 * What this phone or browser can do, found by asking the browser, never by
 * guessing from its name. Anything unsupported gets a plain fallback so the app
 * still works without it: sharing falls back to copy, location is optional, and
 * push on iPhone only exists once the app is added to the Home Screen.
 */

export type Capability = { supported: boolean; note: string | null };

export type DeviceCapabilities = {
  installed: boolean;
  /** iPhone and iPad browsers cannot show an install prompt; the person uses Share, then Add to Home Screen. */
  needsManualInstall: boolean;
  share: Capability;
  files: Capability;
  camera: Capability;
  microphone: Capability;
  location: Capability;
  push: Capability;
};

type NavigatorLike = {
  userAgent?: string;
  standalone?: boolean;
  share?: unknown;
  mediaDevices?: { getUserMedia?: unknown };
  geolocation?: unknown;
  serviceWorker?: unknown;
};

type WindowLike = {
  matchMedia?: (query: string) => { matches: boolean };
  Notification?: unknown;
  PushManager?: unknown;
  File?: unknown;
  isSecureContext?: boolean;
};

const yes: Capability = { supported: true, note: null };
const no = (note: string): Capability => ({ supported: false, note });

export function detectDeviceCapabilities(nav: NavigatorLike, win: WindowLike): DeviceCapabilities {
  const appleMobile = /iPhone|iPad|iPod/i.test(nav.userAgent ?? "");
  const installed = Boolean(win.matchMedia?.("(display-mode: standalone)").matches || nav.standalone === true);
  const secure = win.isSecureContext !== false;
  const getUserMedia = Boolean(nav.mediaDevices?.getUserMedia) && secure;

  let push: Capability;
  if (!secure) push = no("Notifications need a secure (https) connection.");
  else if (!win.Notification || !win.PushManager || !nav.serviceWorker) {
    push = appleMobile && !installed
      ? no("On iPhone, add Rearvy to your Home Screen first, then turn on notifications.")
      : no("This browser does not support push notifications.");
  } else push = yes;

  return {
    installed,
    needsManualInstall: appleMobile && !installed,
    share: nav.share ? yes : no("Sharing out is not available here; use Copy instead."),
    files: win.File ? yes : no("This browser cannot attach files."),
    camera: getUserMedia ? yes : no("Camera access is not available here."),
    microphone: getUserMedia ? yes : no("Microphone access is not available here; type instead."),
    location: nav.geolocation && secure ? yes : no("Location is not available here; it is optional."),
    push,
  };
}
