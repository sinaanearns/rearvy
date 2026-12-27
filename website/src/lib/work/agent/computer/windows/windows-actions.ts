import { z } from "zod";

/**
 * What the agent can do on the user's Windows computer, by looking at its screen. The same shapes are checked again by
 * the desktop app before anything is sent into the virtual machine.
 */
const point = { x: z.number().int().min(0).max(10_000), y: z.number().int().min(0).max(10_000) };

export const windowsActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("click"), ...point }),
  z.object({ type: z.literal("double_click"), ...point }),
  z.object({ type: z.literal("right_click"), ...point }),
  z.object({ type: z.literal("move"), ...point }),
  z.object({ type: z.literal("scroll"), ...point, direction: z.enum(["up", "down"]), amount: z.number().int().min(1).max(20).optional() }),
  z.object({
    type: z.literal("drag"),
    from: z.object(point),
    to: z.object(point),
  }),
  z.object({ type: z.literal("type"), text: z.string().min(1).max(2_000) }),
  z.object({ type: z.literal("press"), key: z.string().regex(/^[A-Za-z0-9+_-]{1,40}$/) }),
  z.object({ type: z.literal("wait"), ms: z.number().int().min(0).max(5_000).optional() }),
]);

export type WindowsAction = z.infer<typeof windowsActionSchema>;

/** The most actions the AI may chain in one reply, when it is sure of each result without looking again. */
export const MAX_ACTIONS_PER_STEP = 4;

export const windowsStepSchema = z.object({
  status: z.enum(["continue", "done", "stuck"]),
  /** One plain sentence for the owner: what is about to happen, or what happened. */
  say: z.string().min(1).max(400),
  action: windowsActionSchema.optional(),
  /** Several moves in a row (for example: press win, type the app's name, press enter) to save a round trip. */
  actions: z.array(windowsActionSchema).min(1).max(MAX_ACTIONS_PER_STEP).optional(),
});

export type WindowsStep = z.infer<typeof windowsStepSchema>;

const TYPE_ALIASES: Record<string, string> = {
  left_click: "click",
  leftclick: "click",
  tap: "click",
  doubleclick: "double_click",
  "double-click": "double_click",
  rightclick: "right_click",
  "right-click": "right_click",
  mouse_move: "move",
  hover: "move",
  key: "press",
  keypress: "press",
  key_press: "press",
  hotkey: "press",
  shortcut: "press",
  text: "type",
  input: "type",
  write: "type",
  sleep: "wait",
  pause: "wait",
};

const KEY_ALIASES: Record<string, string> = {
  return: "enter",
  windows: "win",
  super: "win",
  meta: "win",
  cmd: "ctrl",
  control: "ctrl",
  esc: "escape",
  del: "delete",
  pgup: "pageup",
  pgdn: "pagedown",
  arrowup: "up",
  arrowdown: "down",
  arrowleft: "left",
  arrowright: "right",
};

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

function wholeNumber(value: unknown): unknown {
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Math.round(Number(value));
  return typeof value === "number" && Number.isFinite(value) ? Math.round(value) : value;
}

function normalizePoint(value: unknown): unknown {
  if (Array.isArray(value) && value.length === 2) return { x: wholeNumber(value[0]), y: wholeNumber(value[1]) };
  if (!isObject(value)) return value;
  return { ...value, x: wholeNumber(value.x), y: wholeNumber(value.y) };
}

function normalizeKey(value: unknown): unknown {
  const raw = Array.isArray(value) ? value.join("+") : value;
  if (typeof raw !== "string") return raw;
  return raw
    .split(/[+\s]+/)
    .filter(Boolean)
    .map((part) => KEY_ALIASES[part.toLowerCase()] ?? part.toLowerCase())
    .join("+");
}

/**
 * Models read the action list loosely: fractional coordinates, "key" for "press", "Return" for "enter", `[x, y]` for a
 * point. Everything that clearly means one valid action is rewritten to it; anything else is left for the schema to
 * refuse.
 */
function normalizeAction(value: unknown): unknown {
  if (!isObject(value)) return value;
  const action: Record<string, unknown> = { ...value };
  if (typeof action.type === "string") {
    const lowered = action.type.trim().toLowerCase();
    action.type = TYPE_ALIASES[lowered] ?? lowered;
  } else if (typeof action.action === "string") {
    const lowered = action.action.trim().toLowerCase();
    action.type = TYPE_ALIASES[lowered] ?? lowered;
  }
  if (isObject(action.coordinate) || Array.isArray(action.coordinate)) Object.assign(action, normalizePoint(action.coordinate));
  if (Array.isArray(action.coordinates)) Object.assign(action, normalizePoint(action.coordinates));
  if ("x" in action) action.x = wholeNumber(action.x);
  if ("y" in action) action.y = wholeNumber(action.y);
  if (action.type === "scroll") {
    if (typeof action.direction === "string") action.direction = action.direction.toLowerCase();
    if ("amount" in action) action.amount = Math.min(20, Math.max(1, Number(wholeNumber(action.amount)) || 3));
  }
  if (action.type === "drag") {
    action.from = normalizePoint(action.from ?? action.start);
    action.to = normalizePoint(action.to ?? action.end);
  }
  if (action.type === "press") {
    action.key = normalizeKey(action.key ?? action.keys ?? action.text);
    delete action.keys;
  }
  if (action.type === "type" && typeof action.text !== "string" && typeof action.value === "string") action.text = action.value;
  if (action.type === "wait") {
    const ms = wholeNumber(action.ms ?? action.duration);
    action.ms = typeof ms === "number" ? Math.min(5_000, Math.max(0, ms)) : undefined;
  }
  return action;
}

function normalizeStep(raw: unknown): unknown {
  if (!isObject(raw)) return raw;
  const step: Record<string, unknown> = { ...raw };
  if (typeof step.status === "string") {
    const status = step.status.trim().toLowerCase();
    step.status = status === "complete" || status === "completed" || status === "finished" ? "done" : status === "continuing" || status === "in_progress" ? "continue" : status;
  }
  if (typeof step.say === "string") step.say = step.say.slice(0, 400) || "Working on it.";
  else if (typeof step.message === "string") step.say = step.message.slice(0, 400);
  if (step.action !== undefined) step.action = normalizeAction(step.action);
  if (Array.isArray(step.actions)) {
    step.actions = step.actions.slice(0, MAX_ACTIONS_PER_STEP).map(normalizeAction);
  }
  // A step that is finished or stuck carries no moves; a model that still sends an empty one is not wrong.
  if (step.action === null) delete step.action;
  if (Array.isArray(step.actions) && step.actions.length === 0) delete step.actions;
  return step;
}

/** The first thing wrong with a rejected reply, in plain words, so a retry (and the owner's error) can say why. */
function describeIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return "it did not match the expected shape";
  const where = issue.path.length > 0 ? issue.path.join(".") : "reply";
  return `${where}: ${issue.message}`;
}

/** Pulls the JSON object out of a model reply, which may wrap it in a code fence or add a sentence around it. */
export function parseWindowsStep(text: string): WindowsStep {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("The model did not answer with an action.");
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new Error("The model did not answer with an action.");
  }
  const parsed = windowsStepSchema.safeParse(normalizeStep(raw));
  if (!parsed.success) throw new Error(`The model's action was not valid (${describeIssue(parsed.error)}).`);
  if (parsed.data.status === "continue" && stepActions(parsed.data).length === 0) throw new Error("The model chose to continue without an action.");
  return parsed.data;
}

/** The moves a reply asks for, in order: the chained `actions`, or the single `action`. */
export function stepActions(step: WindowsStep): WindowsAction[] {
  if (step.actions && step.actions.length > 0) return step.actions;
  return step.action ? [step.action] : [];
}
