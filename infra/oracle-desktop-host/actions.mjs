// Turns one desktop action into the argument list of a command run inside the container.
// Everything is an argument array, never a shell string, so no value can inject a command.

export const SCREEN = { width: 1024, height: 768 };
export const MAX_TYPE_CHARS = 2_000;
export const MAX_WAIT_MS = 5_000;

const KEY_PATTERN = /^[A-Za-z0-9_+\-]{1,24}$/;
const APP_PATTERN = /^[A-Za-z0-9._\-]{1,64}$/;
const BUTTON = { left: "1", middle: "2", right: "3" };
const KEY_ALIASES = {
  enter: "Return", return: "Return", esc: "Escape", escape: "Escape", tab: "Tab", space: "space",
  backspace: "BackSpace", delete: "Delete", del: "Delete", up: "Up", down: "Down", left: "Left", right: "Right",
  home: "Home", end: "End", pageup: "Prior", pagedown: "Next", ctrl: "ctrl", control: "ctrl", alt: "alt",
  shift: "shift", cmd: "super", meta: "super", super: "super", win: "super",
};
/** Apps whose usual name is not the name of the program in the image. */
const APP_ALIASES = {
  firefox: "firefox-esr",
  chrome: "chromium",
  browser: "chromium",
  writer: "libreoffice --writer",
  calc: "libreoffice --calc",
  libreoffice: "libreoffice",
};

export class ActionError extends Error {}

function point(x, y) {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= SCREEN.width || y >= SCREEN.height) {
    throw new ActionError(`(${x}, ${y}) is off the ${SCREEN.width}x${SCREEN.height} screen.`);
  }
}

function keyName(key) {
  if (typeof key !== "string" || !KEY_PATTERN.test(key)) throw new ActionError('Keys look like ["enter"] or ["ctrl", "c"].');
  return KEY_ALIASES[key.toLowerCase()] ?? key;
}

/**
 * @returns {{ steps: Array<{ argv: string[], detach?: boolean } | { wait: number }> }}
 */
export function planAction(action) {
  if (!action || typeof action !== "object") throw new ActionError("Unknown desktop action.");
  const xdo = (...args) => ({ argv: ["xdotool", ...args] });
  switch (action.type) {
    case "click": {
      point(action.x, action.y);
      const button = BUTTON[action.button ?? "left"];
      if (!button) throw new ActionError("Unknown mouse button.");
      const repeat = action.double ? ["--repeat", "2", "--delay", "80"] : [];
      return { steps: [xdo("mousemove", String(action.x), String(action.y), "click", ...repeat, button)] };
    }
    case "move":
      point(action.x, action.y);
      return { steps: [xdo("mousemove", String(action.x), String(action.y))] };
    case "drag": {
      const [fx, fy] = Array.isArray(action.from) ? action.from : [];
      const [tx, ty] = Array.isArray(action.to) ? action.to : [];
      point(fx, fy);
      point(tx, ty);
      return {
        steps: [xdo("mousemove", String(fx), String(fy), "mousedown", "1", "mousemove", String(tx), String(ty), "mouseup", "1")],
      };
    }
    case "scroll": {
      const amount = action.amount ?? 3;
      if (!Number.isInteger(amount) || amount < 1 || amount > 20) throw new ActionError("Scroll amount must be between 1 and 20.");
      if (action.direction !== "up" && action.direction !== "down") throw new ActionError("Scroll up or down.");
      const steps = [];
      if (action.x !== undefined || action.y !== undefined) {
        point(action.x ?? -1, action.y ?? -1);
        steps.push(xdo("mousemove", String(action.x), String(action.y)));
      }
      steps.push(xdo("click", "--repeat", String(amount), "--delay", "40", action.direction === "up" ? "4" : "5"));
      return { steps };
    }
    case "type":
      if (typeof action.text !== "string" || !action.text) throw new ActionError("There is no text to type.");
      if (action.text.length > MAX_TYPE_CHARS) throw new ActionError(`Type at most ${MAX_TYPE_CHARS} characters at a time.`);
      return { steps: [xdo("type", "--delay", "12", "--", action.text)] };
    case "key":
      if (!Array.isArray(action.keys) || action.keys.length === 0 || action.keys.length > 4) {
        throw new ActionError('Keys look like ["enter"] or ["ctrl", "c"], up to four at once.');
      }
      return { steps: [xdo("key", "--", action.keys.map(keyName).join("+"))] };
    case "wait":
      if (!Number.isInteger(action.ms) || action.ms < 0 || action.ms > MAX_WAIT_MS) {
        throw new ActionError(`Wait between 0 and ${MAX_WAIT_MS} ms.`);
      }
      return { steps: [{ wait: action.ms }] };
    case "open": {
      const target = String(action.target ?? "").trim();
      const isWeb = /^https?:\/\/[^\s]+$/i.test(target);
      const isFile = /^\/[^\0\n]*$/.test(target);
      if (!isWeb && !isFile) throw new ActionError("Open an http(s) address or an absolute file path.");
      return { steps: [{ argv: ["chromium", isFile ? `file://${target}` : target], detach: true }] };
    }
    case "launch": {
      if (typeof action.app !== "string" || !APP_PATTERN.test(action.app)) throw new ActionError("Launch an application by its name.");
      const mapped = APP_ALIASES[action.app.toLowerCase()] ?? action.app;
      return { steps: [{ argv: mapped.split(" "), detach: true }] };
    }
    default:
      throw new ActionError("Unknown desktop action.");
  }
}

/** Container and volume names come from Rearvy as a hash; anything else is refused before it reaches docker. */
export function isValidName(name) {
  return typeof name === "string" && /^[a-z0-9][a-z0-9-]{7,79}$/.test(name);
}

/** Paths must stay inside the workspace the Rearvy tools use. */
export function isWorkspacePath(path, root = "/vercel/sandbox") {
  if (typeof path !== "string" || path.length === 0 || path.length > 500) return false;
  if (path.includes("\0") || path.includes("\\") || path.split("/").includes("..")) return false;
  return path === root || path.startsWith(`${root}/`);
}

const DOM_KEYS = new Set(["enter", "tab", "escape", "esc", "backspace", "arrowdown", "arrowup", "arrowleft", "arrowright", "pagedown", "pageup", "space"]);

/** Checks one DOM operation before it reaches the page. Returns the clean operation. */
export function planDom(op) {
  if (!op || typeof op !== "object") throw new ActionError("Unknown page operation.");
  const id = () => {
    const n = Number(op.id);
    if (!Number.isInteger(n) || n < 1 || n > 500) throw new ActionError("Use an element number from the latest page snapshot.");
    return n;
  };
  switch (op.op) {
    case "snapshot":
      return { op: "snapshot" };
    case "click":
      return { op: "click", id: id() };
    case "type":
      if (typeof op.text !== "string" || !op.text || op.text.length > MAX_TYPE_CHARS) throw new ActionError(`Type between 1 and ${MAX_TYPE_CHARS} characters.`);
      return { op: "type", id: id(), text: op.text, submit: op.submit === true };
    case "press":
      if (!DOM_KEYS.has(String(op.key).toLowerCase())) throw new ActionError("Press one of: " + [...DOM_KEYS].join(", ") + ".");
      return { op: "press", key: String(op.key).toLowerCase() };
    case "scroll": {
      const amount = op.amount ?? 3;
      if (!Number.isInteger(amount) || amount < 1 || amount > 20) throw new ActionError("Scroll amount must be between 1 and 20.");
      if (op.direction !== "up" && op.direction !== "down") throw new ActionError("Scroll up or down.");
      return { op: "scroll", direction: op.direction, amount };
    }
    case "navigate":
      if (typeof op.url !== "string" || !/^https?:\/\/[^\s]{1,2000}$/i.test(op.url.trim())) throw new ActionError("Navigate to an http(s) address.");
      return { op: "navigate", url: op.url.trim() };
    default:
      throw new ActionError("Unknown page operation.");
  }
}
