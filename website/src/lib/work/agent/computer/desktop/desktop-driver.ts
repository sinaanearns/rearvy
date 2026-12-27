import type { ComputerOwner } from "../computer-driver";

/**
 * The seam between the agent's desktop (a cloud machine with a screen) and the
 * provider behind it. The agent sees the screen as a screenshot and acts with
 * the mouse and keyboard, the same way a person would.
 */

/** Small enough to keep screenshots cheap for a model, big enough for real apps. */
export const DESKTOP_WIDTH = 1024;
export const DESKTOP_HEIGHT = 768;
export const DESKTOP_MAX_ACTIONS_PER_CALL = 12;
export const DESKTOP_MAX_TYPE_CHARS = 2_000;
export const DESKTOP_MAX_WAIT_MS = 5_000;

export type DesktopAction =
  | { type: "click"; x: number; y: number; button?: "left" | "right" | "middle"; double?: boolean }
  | { type: "move"; x: number; y: number }
  | { type: "drag"; from: [number, number]; to: [number, number] }
  | { type: "scroll"; direction: "up" | "down"; amount?: number; x?: number; y?: number }
  | { type: "type"; text: string }
  | { type: "key"; keys: string[] }
  | { type: "wait"; ms: number }
  | { type: "open"; target: string }
  | { type: "launch"; app: string };

/** A page operation by element number, as the browser's own DOM reports it. */
export type DomOp =
  | { op: "snapshot" }
  | { op: "click"; id: number }
  | { op: "type"; id: number; text: string; submit?: boolean }
  | { op: "press"; key: string }
  | { op: "scroll"; direction: "up" | "down"; amount?: number }
  | { op: "navigate"; url: string };

export type DomElement = { id: number; tag: string; type?: string; text: string; href?: string; disabled?: boolean };
export type DomPage = { url: string; title: string; text: string; elements: DomElement[] };

export interface DesktopSession {
  /** Reads or drives the open browser page by DOM. Only desktops that expose the browser's debugging port have it. */
  dom?(op: DomOp): Promise<DomPage>;
  readonly width: number;
  readonly height: number;
  act(action: DesktopAction): Promise<void>;
  /** What the machine runs, e.g. "Debian GNU/Linux 12 (bookworm), x86_64". Only desktops that can run a command have it. */
  os?(): Promise<string>;
  /** Runs a shell command in the computer as its own user (workspace /vercel/sandbox, downloads in downloads/). */
  exec?(command: string, timeoutSeconds: number): Promise<{ exitCode: number | null; stdout: string; stderr: string; timedOut: boolean }>;
  /** PNG of the whole screen. */
  screenshot(): Promise<Buffer>;
  /** Pauses the machine so nothing runs (or bills) between steps. */
  stop(): Promise<void>;
}

export interface DesktopDriver {
  open(input: ComputerOwner & { timeoutMs: number }): Promise<DesktopSession>;
  destroy(input: ComputerOwner): Promise<void>;
}

export class DesktopActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DesktopActionError";
  }
}

const KEY_PATTERN = /^[A-Za-z0-9_+\-]{1,24}$/;
const APP_PATTERN = /^[A-Za-z0-9._\-]{1,64}$/;

function inScreen(x: number, y: number, width: number, height: number) {
  return (
    Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < width && y < height
  );
}

/**
 * Rejects anything a provider might misread: off-screen coordinates, oversized
 * text, shell-like key names, and targets that are not a web page or a file.
 */
export function validateDesktopAction(
  action: DesktopAction,
  screen: { width: number; height: number } = { width: DESKTOP_WIDTH, height: DESKTOP_HEIGHT }
): DesktopAction {
  const { width, height } = screen;
  const point = (x: number, y: number) => {
    if (!inScreen(x, y, width, height)) {
      throw new DesktopActionError(
        `(${x}, ${y}) is off the ${width}x${height} screen. Use pixel coordinates from the latest screenshot.`
      );
    }
  };
  switch (action.type) {
    case "click":
    case "move":
      point(action.x, action.y);
      return action;
    case "drag":
      point(action.from[0], action.from[1]);
      point(action.to[0], action.to[1]);
      return action;
    case "scroll": {
      if (action.x !== undefined || action.y !== undefined) {
        point(action.x ?? -1, action.y ?? -1);
      }
      const amount = action.amount ?? 3;
      if (!Number.isInteger(amount) || amount < 1 || amount > 20) {
        throw new DesktopActionError("Scroll amount must be between 1 and 20.");
      }
      return { ...action, amount };
    }
    case "type":
      if (!action.text) throw new DesktopActionError("There is no text to type.");
      if (action.text.length > DESKTOP_MAX_TYPE_CHARS) {
        throw new DesktopActionError(`Type at most ${DESKTOP_MAX_TYPE_CHARS} characters at a time.`);
      }
      return action;
    case "key":
      if (
        action.keys.length === 0 ||
        action.keys.length > 4 ||
        !action.keys.every((key) => KEY_PATTERN.test(key))
      ) {
        throw new DesktopActionError('Keys look like ["enter"] or ["ctrl", "c"], up to four at once.');
      }
      return action;
    case "wait":
      if (!Number.isInteger(action.ms) || action.ms < 0 || action.ms > DESKTOP_MAX_WAIT_MS) {
        throw new DesktopActionError(`Wait between 0 and ${DESKTOP_MAX_WAIT_MS} ms.`);
      }
      return action;
    case "open": {
      const target = action.target.trim();
      const isWeb = /^https?:\/\/[^\s]+$/i.test(target);
      const isFile = /^\/[^\0\n]*$/.test(target);
      if (!isWeb && !isFile) {
        throw new DesktopActionError("Open an http(s) address or an absolute file path.");
      }
      return { ...action, target };
    }
    case "launch":
      if (!APP_PATTERN.test(action.app)) {
        throw new DesktopActionError("Launch an application by its name, such as `firefox` or `libreoffice`.");
      }
      return action;
    default:
      throw new DesktopActionError("Unknown desktop action.");
  }
}
