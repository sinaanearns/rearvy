import type { WindowsAction } from "./windows-actions";

/** A task the owner showed the computer by doing it once; it can be replayed with one click. */
export type TaughtTask = { id: string; name: string; actions: WindowsAction[] };

export const MAX_TAUGHT_ACTIONS = 200;
export const MAX_TAUGHT_TASKS = 20;
export const MAX_TASK_NAME_CHARS = 60;

/**
 * Adds one action to a recording. Typing arrives one key at a time, so consecutive typed characters become one `type`
 * action. The recording stops growing at MAX_TAUGHT_ACTIONS.
 */
export function recordAction(actions: readonly WindowsAction[], action: WindowsAction): WindowsAction[] {
  if (actions.length >= MAX_TAUGHT_ACTIONS) return [...actions];
  const last = actions[actions.length - 1];
  if (last?.type === "type" && action.type === "type") {
    return [...actions.slice(0, -1), { type: "type", text: last.text + action.text }];
  }
  return [...actions, action];
}

function isAction(value: unknown): value is WindowsAction {
  return Boolean(value) && typeof value === "object" && typeof (value as { type?: unknown }).type === "string";
}

/** Reads saved tasks back from storage, dropping anything that is not a well-formed task. */
export function parseTaughtTasks(raw: string | null): TaughtTask[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const tasks: TaughtTask[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const { id, name, actions } = item as Record<string, unknown>;
    if (typeof id !== "string" || typeof name !== "string" || !Array.isArray(actions)) continue;
    const good = actions.filter(isAction).slice(0, MAX_TAUGHT_ACTIONS);
    if (good.length === 0) continue;
    tasks.push({ id, name: name.slice(0, MAX_TASK_NAME_CHARS), actions: good });
  }
  return tasks.slice(0, MAX_TAUGHT_TASKS);
}

/** A short, readable summary of a recording for the task list, e.g. "4 steps: click, type, press, click". */
export function describeActions(actions: readonly WindowsAction[]): string {
  const kinds = actions.slice(0, 6).map((action) => action.type.replace("_", " "));
  const more = actions.length > 6 ? ", …" : "";
  return `${actions.length} step${actions.length === 1 ? "" : "s"}: ${kinds.join(", ")}${more}`;
}
