import type { WindowsAction } from "./windows-actions";

/** One thing that must be true before Windows can run on this PC. */
export type WindowsPreflightCheck = { id: string; label: string; ok: boolean; detail: string };

export type WindowsVmState = "docker-missing" | "docker-stopped" | "not-installed" | "stopped" | "starting" | "ready";

/** The one thing to do next, as the desktop app worked it out: install or start Docker, fix something, create Windows, or start it. */
export type WindowsNextStep = "install-docker" | "start-docker" | "fix" | "create" | "start";

export type WindowsVmStatus = { state: WindowsVmState; screenPort: number; webPort?: number; downloadUrl?: string };

export type WindowsPreflight = { ok: boolean; checks: WindowsPreflightCheck[]; installedBefore: boolean; docker: "running" | "stopped" | "missing"; next: WindowsNextStep };

export type WindowsScreenshot = { width: number; height: number; jpegBase64: string };

/** `window.electron.windowsComputer`: the desktop app's door to the user's own Windows virtual machine. */
export interface WindowsComputerBridge {
  preflight(): Promise<WindowsPreflight>;
  startDocker(): Promise<{ started: boolean }>;
  installDocker(): Promise<{ method: "winget" | "manual"; url?: string; detail?: string }>;
  status(): Promise<WindowsVmStatus>;
  start(): Promise<WindowsVmStatus>;
  stop(): Promise<WindowsVmStatus>;
  remove(): Promise<WindowsVmStatus>;
  screenshot(options?: { quality?: number }): Promise<WindowsScreenshot>;
  act(action: WindowsAction): Promise<{ ok: boolean }>;
}

/** Sent on `window` by the chat to have the open Windows computer panel carry out an instruction. */
export const WINDOWS_TASK_EVENT = "rearvy:windows-task";
/** Asks the chat side panel to show its Computer tab. */
export const OPEN_COMPUTER_TAB_EVENT = "rearvy:open-computer-tab";

export function getWindowsComputerBridge(): WindowsComputerBridge | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as { electron?: { windowsComputer?: WindowsComputerBridge } }).electron?.windowsComputer ?? null;
}
